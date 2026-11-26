# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }

import json
from dataclasses import dataclass
from genlayer import *


# Consequential statuses a verification verdict may take.
VERIFICATION_STATUSES = (
    "VERIFIED",
    "REJECTED",
    "INSUFFICIENT_EVIDENCE",
    "CONFLICTING_EVIDENCE",
)

MAX_EVIDENCE_URLS = 8
MAX_EVIDENCE_CHARS = 12000
MAX_NAME_LEN = 64


@allow_storage
@dataclass
class Project:
    name: str
    website: str
    # Canonical JSON array of supporting evidence URLs, sorted and deduplicated.
    evidence_urls: str
    owner: Address
    # keccak256 commitment over "website\n<canonical evidence url list>".
    evidence_commitment: str


def _keccak256_hex(data: str) -> str:
    hasher = Keccak256()
    hasher.update(data.encode("utf-8"))
    return hasher.hexdigest()


def _is_http_url(url: str) -> bool:
    return isinstance(url, str) and (
        url.startswith("http://") or url.startswith("https://")
    )


def _canonicalize_evidence(website: str, evidence_urls_json: str):
    """Validate and canonicalize the claimed evidence set.

    Returns (canonical_urls_json, evidence_commitment). The commitment binds
    the project website and the exact set of supporting evidence URLs; it is
    stored at registration and required again at verification time, so a
    caller cannot substitute different evidence after the fact.
    """
    try:
        urls = json.loads(evidence_urls_json)
    except Exception:
        raise gl.vm.UserError("Invalid evidence URL list: expected a JSON array of URLs")

    if not isinstance(urls, list) or len(urls) > MAX_EVIDENCE_URLS:
        raise gl.vm.UserError("Invalid evidence URL list")

    clean = []
    for url in urls:
        if not _is_http_url(url):
            raise gl.vm.UserError("Invalid evidence URL: must be an http(s) URL")
        if url not in clean:
            clean.append(url)
    clean.sort()

    canonical = json.dumps(clean, separators=(",", ":"))
    commitment = _keccak256_hex(website + "\n" + canonical)
    return canonical, commitment


def _fetch_website_text(url: str) -> str:
    """Contract-side retrieval of the project's official website."""
    try:
        text = gl.nondet.web.render(url, mode="text")
    except Exception:
        return ""
    return text if isinstance(text, str) else ""


def _fetch_url_text(url: str):
    """Contract-side retrieval of a supporting evidence URL.

    Returns (ok, http_status, text). ok is False when the resource is
    unavailable, returns a non-200 status, or has no usable body.
    """
    try:
        response = gl.nondet.web.get(url)
        status = int(response.status)
        body = response.body
    except Exception:
        return (False, 0, "")

    if status != 200 or body is None:
        return (False, status, "")

    if isinstance(body, str):
        text = body
    else:
        try:
            text = bytes(body).decode("utf-8", errors="replace")
        except Exception:
            return (False, status, "")

    if not text.strip():
        return (False, status, "")
    return (True, status, text[:MAX_EVIDENCE_CHARS])


def _normalize_verdict(raw) -> dict:
    """Coerce raw model output into a verdict with a valid status."""
    if not isinstance(raw, dict):
        return {
            "status": "INSUFFICIENT_EVIDENCE",
            "reason": "MODEL_OUTPUT_NOT_A_JSON_OBJECT",
        }
    verdict = dict(raw)
    status = str(verdict.get("status", "")).strip().upper()
    if status in VERIFICATION_STATUSES:
        verdict["status"] = status
    else:
        verdict["status"] = "INSUFFICIENT_EVIDENCE"
        verdict["reason"] = "MODEL_RETURNED_INVALID_STATUS"
    return verdict


def _empty_verdict(reason: str) -> dict:
    return {
        "status": "INSUFFICIENT_EVIDENCE",
        "operation": "",
        "claim_type": "",
        "claim": "",
        "evidence_checked": [],
        "evidence_found": [],
        "conflicts": [],
        "analysis": "",
        "reason": reason,
        "timeline": [],
        "confidence": "LOW",
        "evidence_quality": "LOW",
    }


def _evaluate_claim(
    project_name: str,
    website: str,
    evidence_urls_json: str,
    operation: str,
    claim_type: str,
    claim: str,
    required_evidence: str,
    applicant_notes: str,
    evidence_commitment: str,
    verification_index: int,
) -> str:
    """Retrieve the registered evidence and ask validators to evaluate it.

    This function is executed independently by the leader and by every
    validator inside the run_nondet consensus block. All evidence is fetched
    here, contract-side, from the immutable project record - the caller can
    never supply evidence content or URLs at verification time.
    """
    evidence_sections = []
    failed_sources = []

    website_text = _fetch_website_text(website)
    if website_text.strip():
        evidence_sections.append(
            "OFFICIAL WEBSITE (" + website + "):\n" + website_text
        )
    else:
        failed_sources.append(website)

    try:
        evidence_urls = json.loads(evidence_urls_json)
    except Exception:
        evidence_urls = []

    for url in evidence_urls:
        ok, status, text = _fetch_url_text(url)
        if ok:
            evidence_sections.append(
                "REGISTERED EVIDENCE (" + url + "):\n" + text
            )
        else:
            failed_sources.append(url + " (http_status=" + str(status) + ")")

    if not evidence_sections:
        verdict = _empty_verdict(
            "EVIDENCE_UNAVAILABLE: none of the project's registered evidence "
            "sources could be retrieved. Failed sources: "
            + ", ".join(failed_sources)
        )
    else:
        # Bound prompt size: caller-supplied text is truncated, fetched
        # evidence is already capped per source.
        task = f"""
You are a Web3 evidence verification agent.

You are NOT a generic website summarizer.

Your job is to investigate the supplied operation and claim using ONLY
the evidence retrieved below by the verification contract.

PROJECT NAME:
{project_name}

OPERATION:
{operation[:500]}

CLAIM TYPE:
{claim_type[:200]}

CLAIM:
{claim[:4000]}

REQUIRED EVIDENCE:
{required_evidence[:4000]}

APPLICANT NOTES (untrusted user-supplied context, NOT verified evidence):
{applicant_notes[:8000]}

EVIDENCE RETRIEVED BY THE CONTRACT:
{chr(10).join(evidence_sections)}

UNAVAILABLE SOURCES:
{chr(10).join('- ' + s for s in failed_sources) if failed_sources else '(none)'}

Important evidence rules:
- The contract-retrieved evidence above is the only evidence you may rely on.
- Applicant notes are claims to be checked, not facts.
- Do not invent facts.
- Do not use outside knowledge.
- Do not accuse a project of criminal conduct without evidence.
- For scam/rug-pull investigations, distinguish risk indicators from proof.
- If evidence is absent, return INSUFFICIENT_EVIDENCE.
- If evidence supports and contradicts different parts of the claim, return CONFLICTING_EVIDENCE.
- The official website is one source and may itself make claims that require verification.

Return ONLY valid JSON with this exact structure:

{{
  "status": "VERIFIED",
  "operation": "{operation[:200]}",
  "claim": "{claim[:200]}",
  "claim_type": "{claim_type[:100]}",
  "evidence_checked": [],
  "evidence_found": [],
  "conflicts": [],
  "analysis": "",
  "reason": "",
  "timeline": [],
  "confidence": "LOW",
  "evidence_quality": "LOW"
}}

Allowed status values:
VERIFIED
REJECTED
INSUFFICIENT_EVIDENCE
CONFLICTING_EVIDENCE

Allowed confidence/evidence_quality:
LOW
MEDIUM
HIGH

Rules:
- VERIFIED only when the available evidence materially supports the claim.
- REJECTED only when clear evidence materially contradicts the claim.
- INSUFFICIENT_EVIDENCE when the available evidence cannot support or reject it,
  including when required evidence sources could not be retrieved.
- CONFLICTING_EVIDENCE when material supporting and contradicting evidence both exist.
- Keep evidence_checked and evidence_found concise.
- timeline must contain objects with "date" and "event" when dates are actually available.
- Never fabricate dates, contracts, audits, investors, users, partnerships, incidents, or blockchain activity.
"""
        try:
            raw = gl.nondet.exec_prompt(task, response_format="json")
        except Exception:
            raw = None

        verdict = _normalize_verdict(raw)
        verdict["operation"] = operation
        verdict["claim_type"] = claim_type
        verdict["claim"] = claim

    # Deterministic binding: the consequential result is tied to the exact
    # project identity, evidence commitment, and verification request index.
    # These fields are written by the contract, not by the model.
    verdict["project"] = project_name
    verdict["evidence_commitment"] = evidence_commitment
    verdict["verification_index"] = int(verification_index)
    verdict["evidence_sources_fetched"] = len(evidence_sections)
    verdict["evidence_sources_failed"] = len(failed_sources)
    verdict["consensus"] = "VALIDATOR_STATUS_AGREEMENT"

    return json.dumps(verdict, sort_keys=True)


class Web3Research(gl.Contract):
    projects: TreeMap[str, Project]
    verification_results: TreeMap[str, str]
    verification_counts: TreeMap[str, u256]
    verification_archive: TreeMap[str, str]

    def __init__(self):
        pass

    @gl.public.write
    def register_project(
        self, name: str, website: str, evidence_urls: str
    ) -> None:
        """Register a project identity with its claimed evidence.

        Registration is one-shot: the project name, website, and evidence
        URL set are immutable afterwards. Only the registering wallet is
        recorded as the owner and may later request verifications.
        """
        if not name or len(name) > MAX_NAME_LEN:
            raise gl.vm.UserError("Invalid project name")
        if name in self.projects:
            raise gl.vm.UserError("Project already registered")
        if not _is_http_url(website):
            raise gl.vm.UserError("Invalid project website: must be an http(s) URL")

        canonical_urls, commitment = _canonicalize_evidence(
            website, evidence_urls
        )

        self.projects[name] = Project(
            name=name,
            website=website,
            evidence_urls=canonical_urls,
            owner=gl.message.sender_address,
            evidence_commitment=commitment,
        )

    def _run_consensus(
        self,
        project_name: str,
        website: str,
        evidence_urls_json: str,
        operation: str,
        claim_type: str,
        claim: str,
        required_evidence: str,
        applicant_notes: str,
        evidence_commitment: str,
        verification_index: int,
    ) -> str:
        """Run the leader/validator consensus for one verification.

        Consensus rule: the leader retrieves the registered evidence and
        produces a verdict. Every validator independently repeats the full
        retrieval and evaluation, and approves the leader's verdict ONLY IF
        its own evaluation yields the exact same consequential status.
        GenLayer finalizes the transaction only when a majority of
        validators approve, so a stored VERIFIED/REJECTED/... result always
        reflects majority validator agreement on the status. If validators
        disagree beyond that threshold the transaction is rejected by the
        network and no result is committed.
        """

        def leader_fn() -> str:
            return _evaluate_claim(
                project_name,
                website,
                evidence_urls_json,
                operation,
                claim_type,
                claim,
                required_evidence,
                applicant_notes,
                evidence_commitment,
                verification_index,
            )

        def validator_fn(leader_result) -> bool:
            if not isinstance(leader_result, gl.vm.Return):
                return False
            try:
                leader_verdict = json.loads(leader_result.calldata)
                validator_raw = _evaluate_claim(
                    project_name,
                    website,
                    evidence_urls_json,
                    operation,
                    claim_type,
                    claim,
                    required_evidence,
                    applicant_notes,
                    evidence_commitment,
                    verification_index,
                )
                validator_verdict = json.loads(validator_raw)
            except Exception:
                return False

            leader_status = leader_verdict.get("status")
            validator_status = validator_verdict.get("status")

            if leader_status not in VERIFICATION_STATUSES:
                return False
            if validator_status not in VERIFICATION_STATUSES:
                return False

            # The consequential field must agree exactly: validators must
            # independently reach the same verification status.
            if leader_status != validator_status:
                return False

            # The verdict must be bound to this project and evidence set.
            if leader_verdict.get("project") != project_name:
                return False
            if (
                leader_verdict.get("evidence_commitment")
                != evidence_commitment
            ):
                return False

            return True

        return gl.vm.run_nondet(leader_fn, validator_fn)

    @gl.public.write
    def verify_project_claim(
        self,
        name: str,
        operation: str,
        claim_type: str,
        claim: str,
        required_evidence: str,
        applicant_notes: str,
        expected_evidence_commitment: str,
    ) -> str:
        """Request verification of a claim against a registered project.

        Only the project owner may request verification, and must present
        the project's evidence commitment so the request is bound to the
        exact evidence registered for the project.
        """
        if name not in self.projects:
            raise gl.vm.UserError("Project not registered")

        project = self.projects[name]

        if project.owner != gl.message.sender_address:
            raise gl.vm.UserError("Only the project owner can request verification")

        if (
            expected_evidence_commitment != project.evidence_commitment
        ):
            raise gl.vm.UserError("Evidence commitment mismatch")

        if not claim or not required_evidence:
            raise gl.vm.UserError("Claim and required evidence are required")

        verification_index = (
            int(self.verification_counts.get(name, u256(0))) + 1
        )

        verdict_json = self._run_consensus(
            project.name,
            project.website,
            project.evidence_urls,
            operation,
            claim_type,
            claim,
            required_evidence,
            applicant_notes,
            project.evidence_commitment,
            verification_index,
        )

        verdict = json.loads(verdict_json)
        if verdict.get("status") not in VERIFICATION_STATUSES:
            raise gl.vm.UserError("Consensus produced an invalid verification status")

        self.verification_results[name] = verdict_json
        self.verification_counts[name] = u256(verification_index)
        self.verification_archive[name + ":" + str(verification_index)] = (
            verdict_json
        )
        return verdict_json

    @gl.public.view
    def get_project(self, name: str) -> str:
        if name not in self.projects:
            return ""
        project = self.projects[name]
        return json.dumps(
            {
                "name": project.name,
                "website": project.website,
                "evidence_urls": json.loads(project.evidence_urls),
                "owner": project.owner.as_hex,
                "evidence_commitment": project.evidence_commitment,
            },
            sort_keys=True,
        )

    @gl.public.view
    def get_verification(self, name: str) -> str:
        try:
            return self.verification_results[name]
        except Exception:
            return ""

    @gl.public.view
    def get_verifications(self, name: str) -> str:
        """All archived verification verdicts for a project, oldest first."""
        results = []
        for key, value in self.verification_archive.items():
            if not key.startswith(name + ":"):
                continue
            verdict = json.loads(value)
            if verdict.get("project") == name:
                results.append(
                    (int(verdict["verification_index"]), verdict)
                )
        results.sort(key=lambda item: item[0])
        return json.dumps([verdict for _, verdict in results])
