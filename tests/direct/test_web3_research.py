"""Direct-mode tests for the Web3 Project Verification contract.

These tests prove the three steward requirements:

1. Authorized immutable project identity — only the registrant owns a
   project, registration is one-shot, and there is no mutation path.
2. Contract-side evidence retrieval — verification fetches the website and
   registered evidence URLs itself; callers cannot inject evidence.
3. Validator consensus — the stored verdict is produced by
   ``gl.vm.run_nondet`` whose validator independently re-fetches and
   re-evaluates the evidence and must reproduce the same status.
"""

import json

from tests.direct.conftest import to_hex


WEBSITE = "https://project.example"
EVIDENCE_URL = "https://docs.project.example/audit"
PROJECT = "TestProject"

VERIFIED_VERDICT = {
    "status": "VERIFIED",
    "operation": "CLAIM_VERIFICATION",
    "claim": "The project has a completed security audit.",
    "claim_type": "Security",
    "evidence_checked": ["audit report"],
    "evidence_found": ["audit report"],
    "conflicts": [],
    "analysis": "The audit report supports the claim.",
    "reason": "Evidence supports the claim.",
    "timeline": [],
    "confidence": "HIGH",
    "evidence_quality": "HIGH",
}

REJECTED_VERDICT = dict(VERIFIED_VERDICT, status="REJECTED")

CLAIM_ARGS = dict(
    operation="CLAIM_VERIFICATION",
    claim_type="Security",
    claim="The project has a completed security audit.",
    required_evidence="A published audit report.",
    applicant_notes="",
)


def _deploy(direct_deploy):
    return direct_deploy("contracts/web3_research.py")


def _register(contract, direct_vm, direct_alice, name=PROJECT,
              website=WEBSITE, evidence_urls=None):
    if evidence_urls is None:
        evidence_urls = [EVIDENCE_URL]
    direct_vm.sender = direct_alice
    contract.register_project(
        name, website, json.dumps(evidence_urls)
    )


def _get_commitment(contract, name=PROJECT):
    return json.loads(contract.get_project(name))["evidence_commitment"]


def _mock_evidence(direct_vm, llm_response):
    direct_vm.mock_web(
        r".*project\.example.*",
        {"status": 200, "body": "Official project website content."},
    )
    direct_vm.mock_web(
        r".*docs\.project\.example.*",
        {"status": 200, "body": "Independent audit report content."},
    )
    direct_vm.mock_llm(
        r".*Web3 evidence verification agent.*",
        json.dumps(llm_response),
    )


def _verify(contract, commitment, name=PROJECT, **overrides):
    args = dict(CLAIM_ARGS)
    args.update(overrides)
    return contract.verify_project_claim(
        name,
        args["operation"],
        args["claim_type"],
        args["claim"],
        args["required_evidence"],
        args["applicant_notes"],
        commitment,
    )


# ---------------------------------------------------------------------------
# Requirement 1: authorized immutable project identity
# ---------------------------------------------------------------------------


def test_register_project_success(direct_vm, direct_deploy, direct_alice):
    contract = _deploy(direct_deploy)
    _register(contract, direct_vm, direct_alice)

    project = json.loads(contract.get_project(PROJECT))
    assert project["name"] == PROJECT
    assert project["website"] == WEBSITE
    assert project["evidence_urls"] == [EVIDENCE_URL]
    assert project["owner"] == to_hex(direct_alice)
    assert len(project["evidence_commitment"]) == 64


def test_duplicate_registration_rejected(direct_vm, direct_deploy,
                                         direct_alice, direct_bob):
    contract = _deploy(direct_deploy)
    _register(contract, direct_vm, direct_alice)

    # Even the owner cannot re-register / replace the project identity.
    direct_vm.sender = direct_alice
    with direct_vm.expect_revert("Project already registered"):
        contract.register_project(PROJECT, "https://evil.example", "[]")

    # A different caller cannot take over the name either.
    direct_vm.sender = direct_bob
    with direct_vm.expect_revert("Project already registered"):
        contract.register_project(PROJECT, "https://evil.example", "[]")

    # The original identity is untouched.
    assert json.loads(contract.get_project(PROJECT))["website"] == WEBSITE


def test_register_rejects_invalid_inputs(direct_vm, direct_deploy,
                                         direct_alice):
    contract = _deploy(direct_deploy)
    direct_vm.sender = direct_alice

    with direct_vm.expect_revert("Invalid project website"):
        contract.register_project("BadSite", "notaurl", "[]")

    with direct_vm.expect_revert("Invalid evidence URL list"):
        contract.register_project("BadJson", WEBSITE, "not-json")

    with direct_vm.expect_revert("Invalid evidence URL"):
        contract.register_project(
            "BadUrl", WEBSITE, json.dumps(["ftp://x"])
        )

    with direct_vm.expect_revert("Invalid project name"):
        contract.register_project("", WEBSITE, "[]")


def test_verify_unregistered_project_rejected(direct_vm, direct_deploy,
                                              direct_alice):
    contract = _deploy(direct_deploy)
    direct_vm.sender = direct_alice
    with direct_vm.expect_revert("Project not registered"):
        _verify(contract, "0" * 64, name="Ghost")


def test_verify_requires_owner(direct_vm, direct_deploy, direct_alice,
                               direct_bob):
    contract = _deploy(direct_deploy)
    _register(contract, direct_vm, direct_alice)
    commitment = _get_commitment(contract)

    direct_vm.sender = direct_bob
    with direct_vm.expect_revert("Only the project owner"):
        _verify(contract, commitment)


def test_verify_rejects_wrong_commitment(direct_vm, direct_deploy,
                                         direct_alice):
    contract = _deploy(direct_deploy)
    _register(contract, direct_vm, direct_alice)

    # Attacker tries to verify against a different evidence set.
    with direct_vm.expect_revert("Evidence commitment mismatch"):
        _verify(contract, "f" * 64)

    # No result was stored.
    assert contract.get_verification(PROJECT) == ""


# ---------------------------------------------------------------------------
# Requirements 2-5: contract-side retrieval + validator consensus
# ---------------------------------------------------------------------------


def test_verify_verified_with_validator_agreement(direct_vm, direct_deploy,
                                                  direct_alice):
    contract = _deploy(direct_deploy)
    _register(contract, direct_vm, direct_alice)
    commitment = _get_commitment(contract)

    _mock_evidence(direct_vm, VERIFIED_VERDICT)

    direct_vm.sender = direct_alice
    result = _verify(contract, commitment)
    verdict = json.loads(result)

    assert verdict["status"] == "VERIFIED"
    assert verdict["project"] == PROJECT
    assert verdict["evidence_commitment"] == commitment
    assert verdict["verification_index"] == 1
    assert verdict["consensus"] == "VALIDATOR_STATUS_AGREEMENT"
    assert verdict["evidence_sources_fetched"] == 2

    # The stored result is the same consensus-bound verdict.
    stored = json.loads(contract.get_verification(PROJECT))
    assert stored["status"] == "VERIFIED"
    assert stored["evidence_commitment"] == commitment

    # A validator that independently re-evaluates with the same evidence
    # reaches the same status and approves the leader's verdict.
    assert direct_vm.run_validator() is True


def test_missing_evidence_is_not_verified(direct_vm, direct_deploy,
                                          direct_alice):
    contract = _deploy(direct_deploy)
    # No web mocks at all: every registered source fails to retrieve.
    _register(contract, direct_vm, direct_alice)
    commitment = _get_commitment(contract)

    direct_vm.sender = direct_alice
    result = _verify(contract, commitment)
    verdict = json.loads(result)
    assert verdict["status"] == "INSUFFICIENT_EVIDENCE"
    assert "EVIDENCE_UNAVAILABLE" in verdict["reason"]
    assert verdict["evidence_sources_fetched"] == 0
    # The deterministic failure verdict is reproduced identically by a
    # validator, so it can reach consensus and be stored as not-verified.
    assert direct_vm.run_validator() is True


def test_invalid_model_status_not_verified(direct_vm, direct_deploy,
                                           direct_alice):
    contract = _deploy(direct_deploy)
    _register(contract, direct_vm, direct_alice)
    commitment = _get_commitment(contract)

    bad = dict(VERIFIED_VERDICT, status="PROBABLY_FINE")
    _mock_evidence(direct_vm, bad)

    direct_vm.sender = direct_alice
    verdict = json.loads(_verify(contract, commitment))
    assert verdict["status"] == "INSUFFICIENT_EVIDENCE"
    assert verdict["reason"] == "MODEL_RETURNED_INVALID_STATUS"


def test_validator_disagreement_blocks_result(direct_vm, direct_deploy,
                                              direct_alice):
    """If a validator's independent evaluation disagrees on status, its
    vote is False — on-chain this prevents majority agreement and the
    transaction (and therefore the stored result) is rejected."""
    contract = _deploy(direct_deploy)
    _register(contract, direct_vm, direct_alice)
    commitment = _get_commitment(contract)

    _mock_evidence(direct_vm, VERIFIED_VERDICT)

    direct_vm.sender = direct_alice
    _verify(contract, commitment)
    assert direct_vm.run_validator() is True

    # Now simulate a validator that sees different evidence and reaches a
    # different status.
    direct_vm.clear_mocks()
    _mock_evidence(direct_vm, REJECTED_VERDICT)
    assert direct_vm.run_validator() is False


def test_leader_error_produces_no_approval(direct_vm, direct_deploy,
                                           direct_alice):
    contract = _deploy(direct_deploy)
    _register(contract, direct_vm, direct_alice)
    commitment = _get_commitment(contract)

    _mock_evidence(direct_vm, VERIFIED_VERDICT)
    direct_vm.sender = direct_alice
    _verify(contract, commitment)

    # A validator observing a leader-side failure cannot approve.
    assert direct_vm.run_validator(leader_error=Exception("boom")) is False


def test_evidence_substitution_rejected(direct_vm, direct_deploy,
                                        direct_alice):
    """Registering evidence A then attempting to verify evidence B fails:
    the commitment binds website + exact evidence URL set."""
    contract = _deploy(direct_deploy)
    _register(
        contract, direct_vm, direct_alice,
        evidence_urls=["https://docs.project.example/audit"],
    )
    commitment = _get_commitment(contract)

    # A commitment from a *different* evidence set cannot be used.
    with direct_vm.expect_revert("Evidence commitment mismatch"):
        _verify(contract, "f" * 64)
    with direct_vm.expect_revert("Evidence commitment mismatch"):
        _verify(contract, "0" * 64)

    # And the stored project still references evidence A only.
    project = json.loads(contract.get_project(PROJECT))
    assert project["evidence_urls"] == [
        "https://docs.project.example/audit"
    ]
    assert project["evidence_commitment"] == commitment


def test_verification_history_is_bound_per_request(direct_vm, direct_deploy,
                                                   direct_alice):
    contract = _deploy(direct_deploy)
    _register(contract, direct_vm, direct_alice)
    commitment = _get_commitment(contract)

    _mock_evidence(direct_vm, VERIFIED_VERDICT)
    direct_vm.sender = direct_alice
    _verify(contract, commitment)

    direct_vm.clear_mocks()
    _mock_evidence(direct_vm, REJECTED_VERDICT)
    _verify(contract, commitment)

    history = json.loads(contract.get_verifications(PROJECT))
    assert len(history) == 2
    indexes = {v["verification_index"] for v in history}
    assert indexes == {1, 2}
    # Every archived verdict is bound to the same project + evidence.
    for v in history:
        assert v["project"] == PROJECT
        assert v["evidence_commitment"] == commitment

    # Latest result view returns the most recent verdict.
    assert json.loads(contract.get_verification(PROJECT))[
        "verification_index"
    ] == 2
