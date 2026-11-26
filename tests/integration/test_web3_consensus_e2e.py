"""End-to-end consensus tests for Web3Research against a local GenLayer
simulator (glsim) with real multi-validator execution.

These tests exercise the actual on-chain path: contract-side evidence
retrieval, independent validator re-evaluation, majority agreement, and
storage only after consensus. Web/LLM nondeterminism is mocked per
transaction via SimConfig so results are deterministic; the production
contract is unchanged.

Run with: gltest tests/integration/ -v -s   (glsim on :4000)
"""

import json

import pytest
from gltest import get_contract_factory, get_accounts, get_default_account
from gltest.assertions import tx_execution_succeeded

PROJECT = "GenLayer"
WEBSITE = "https://www.genlayer.com"
EVIDENCE_URL = "https://docs.genlayer.com/introduction"

CLAIM_ARGS = [
    "CLAIM_VERIFICATION",
    "Technology & Product",
    "GenLayer enables smart contracts to interact with web data.",
    "Official GenLayer documentation describing web-interactive contracts.",
    "",
]

VERIFIED_MODEL_OUTPUT = json.dumps(
    {
        "status": "VERIFIED",
        "operation": "CLAIM_VERIFICATION",
        "claim": "placeholder",
        "claim_type": "Technology & Product",
        "evidence_checked": [WEBSITE, EVIDENCE_URL],
        "evidence_found": ["smart contracts can interact with web data"],
        "conflicts": [],
        "analysis": "Retrieved evidence supports the claim.",
        "reason": "",
        "timeline": [],
        "confidence": "HIGH",
        "evidence_quality": "HIGH",
    }
)


def _sim_context(web_mocks: dict, llm_responses: dict) -> dict:
    """Build a transaction_context that gives every validator identical
    deterministic web/LLM responses (glsim installs validators[0]'s mocks
    for the whole execution)."""
    plugin_config = {
        "mock_web_response": {"nondet_web_request": web_mocks},
        "mock_response": {"response": llm_responses},
    }
    validator = {
        "stake": 1,
        "provider": "glsim",
        "model": "direct",
        "config": {},
        "plugin": "glsim",
        "plugin_config": plugin_config,
    }
    return {"validators": [dict(validator) for _ in range(5)]}


def _ok_web_mocks() -> dict:
    return {
        EVIDENCE_URL: {
            "method": "GET",
            "status": 200,
            "body": "GenLayer documentation: intelligent contracts that can "
            "interact with web data and AI models.",
        },
        WEBSITE: {
            "method": "GET",
            "status": 200,
            "body": "<html><body>GenLayer - web3 research network</body></html>",
        },
    }


def _deploy_and_register(contract_name="Web3Research", project=PROJECT):
    factory = get_contract_factory(contract_name)
    contract = factory.deploy()
    result = contract.register_project(
        args=[project, WEBSITE, json.dumps([EVIDENCE_URL])]
    ).transact()
    assert tx_execution_succeeded(result)
    return contract


def _commitment(contract, project=PROJECT):
    return json.loads(contract.get_project(args=[project]).call())[
        "evidence_commitment"
    ]


def _verify_args(contract, project=PROJECT, commitment=None):
    return [project] + CLAIM_ARGS + [
        commitment if commitment is not None else _commitment(contract, project)
    ]


def _consensus_agreements(receipt) -> int:
    votes = (receipt.get("consensus_data") or {}).get("votes") or {}
    return sum(1 for v in votes.values() if v == "agree")


@pytest.mark.integration
def test_verified_result_after_validator_consensus():
    """Happy path: evidence retrieved contract-side, every validator
    re-evaluates it, majority agrees -> VERIFIED stored and bound."""
    contract = _deploy_and_register()

    receipt = contract.verify_project_claim(
        args=_verify_args(contract)
    ).transact(
        transaction_context=_sim_context(
            _ok_web_mocks(), {".*": VERIFIED_MODEL_OUTPUT}
        )
    )

    assert tx_execution_succeeded(receipt)
    # Real multi-validator consensus: majority of validators approved.
    assert _consensus_agreements(receipt) >= 3

    result = json.loads(contract.get_verification(args=[PROJECT]).call())

    assert result["status"] == "VERIFIED"
    assert result["project"] == PROJECT
    assert result["evidence_commitment"] == _commitment(contract)
    assert result["verification_index"] == 1
    assert result["consensus"] == "VALIDATOR_STATUS_AGREEMENT"
    assert result["evidence_sources_fetched"] == 2
    assert result["evidence_sources_failed"] == 0


@pytest.mark.integration
def test_verification_history_bound_per_request():
    """Each verification is archived under its own index; history cannot be
    replayed across projects or requests."""
    contract = _deploy_and_register()
    ctx = _sim_context(_ok_web_mocks(), {".*": VERIFIED_MODEL_OUTPUT})

    for _ in range(2):
        receipt = contract.verify_project_claim(
            args=_verify_args(contract)
        ).transact(transaction_context=ctx)
        assert tx_execution_succeeded(receipt)

    history = json.loads(contract.get_verifications(args=[PROJECT]).call())
    assert [v["verification_index"] for v in history] == [1, 2]
    assert all(v["project"] == PROJECT for v in history)
    assert all(
        v["evidence_commitment"] == _commitment(contract) for v in history
    )

    # A different project has no verification history.
    other = "OtherProject"
    result = contract.register_project(
        args=[other, WEBSITE, "[]"]
    ).transact()
    assert tx_execution_succeeded(result)
    assert contract.get_verifications(args=[other]).call() == "[]"


@pytest.mark.integration
def test_evidence_commitment_mismatch_rejected():
    """Substituting a different evidence commitment reverts; nothing is
    stored."""
    contract = _deploy_and_register()

    result = contract.verify_project_claim(
        args=_verify_args(contract, commitment="0x" + "00" * 32)
    ).transact(transaction_context=_sim_context(_ok_web_mocks(), {".*": "{}"}))

    assert not tx_execution_succeeded(result)
    assert contract.get_verification(args=[PROJECT]).call() == ""


@pytest.mark.integration
def test_non_owner_cannot_verify_or_mutate():
    """Only the registering owner may request verification; other accounts
    cannot verify or re-register the identity."""
    contract = _deploy_and_register()
    other = get_accounts()[1]
    other_contract = contract.connect(other)

    result = other_contract.verify_project_claim(
        args=_verify_args(contract)
    ).transact(transaction_context=_sim_context(_ok_web_mocks(), {".*": "{}"}))
    assert not tx_execution_succeeded(result)

    dup = other_contract.register_project(
        args=[PROJECT, "https://evil.example", "[]"]
    ).transact()
    assert not tx_execution_succeeded(dup)

    # Owner record unchanged.
    project = json.loads(contract.get_project(args=[PROJECT]).call())
    assert project["website"] == WEBSITE
    assert project["evidence_urls"] == [EVIDENCE_URL]


@pytest.mark.integration
def test_missing_evidence_is_insufficient_not_verified():
    """When every registered source fails retrieval the consensus result is
    INSUFFICIENT_EVIDENCE - never VERIFIED."""
    contract = _deploy_and_register()

    dead_mocks = {
        EVIDENCE_URL: {"method": "GET", "status": 404, "body": ""},
        WEBSITE: {"method": "GET", "status": 404, "body": ""},
    }
    receipt = contract.verify_project_claim(
        args=_verify_args(contract)
    ).transact(transaction_context=_sim_context(dead_mocks, {}))

    assert tx_execution_succeeded(receipt)

    result = json.loads(contract.get_verification(args=[PROJECT]).call())
    assert result["status"] == "INSUFFICIENT_EVIDENCE"
    assert result["status"] != "VERIFIED"
    assert result["reason"].startswith("EVIDENCE_UNAVAILABLE")
    assert result["evidence_sources_fetched"] == 0
    assert result["project"] == PROJECT
    assert result["evidence_commitment"] == _commitment(contract)


@pytest.mark.integration
def test_verify_unregistered_project_rejected():
    factory = get_contract_factory("Web3Research")
    contract = factory.deploy()

    result = contract.verify_project_claim(
        args=["Ghost", "op", "type", "claim", "evidence", "", "0x" + "00" * 32]
    ).transact(transaction_context=_sim_context({}, {}))

    assert not tx_execution_succeeded(result)
