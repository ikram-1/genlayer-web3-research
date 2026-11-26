import json

import pytest
from gltest import get_contract_factory
from gltest.assertions import tx_execution_succeeded


PROJECT = "GenLayer"
WEBSITE = "https://www.genlayer.com"
EVIDENCE_URL = "https://www.genlayer.com/technology"

CLAIM_ARGS = [
    "CLAIM_VERIFICATION",
    "Technology & Product",
    "GenLayer enables smart contracts to interact with web data.",
    "Official GenLayer website evidence stating that smart contracts can interact with web data.",
    "",
]


def _register(contract):
    result = contract.register_project(
        args=[PROJECT, WEBSITE, json.dumps([EVIDENCE_URL])]
    ).transact()
    assert tx_execution_succeeded(result)


def _commitment(contract):
    project = json.loads(contract.get_project(args=[PROJECT]).call())
    return project["evidence_commitment"]


@pytest.mark.integration
def test_register_and_get_project():
    factory = get_contract_factory("Web3Research")
    contract = factory.deploy()
    _register(contract)

    result = json.loads(contract.get_project(args=[PROJECT]).call())

    assert result["name"] == PROJECT
    assert result["website"] == WEBSITE
    assert result["evidence_urls"] == [EVIDENCE_URL]
    assert result["evidence_commitment"]


@pytest.mark.integration
def test_duplicate_registration_rejected():
    factory = get_contract_factory("Web3Research")
    contract = factory.deploy()
    _register(contract)

    result = contract.register_project(
        args=[PROJECT, "https://evil.example", "[]"]
    ).transact()

    assert not tx_execution_succeeded(result)


@pytest.mark.integration
def test_verify_project_claim_v2():
    factory = get_contract_factory("Web3Research")
    contract = factory.deploy()
    _register(contract)

    verify_result = contract.verify_project_claim(
        args=[PROJECT] + CLAIM_ARGS + [_commitment(contract)]
    ).transact()

    assert tx_execution_succeeded(verify_result)

    result = json.loads(contract.get_verification(args=[PROJECT]).call())

    assert result["project"] == PROJECT
    assert result["status"] in (
        "VERIFIED",
        "REJECTED",
        "INSUFFICIENT_EVIDENCE",
        "CONFLICTING_EVIDENCE",
    )
    assert result["evidence_commitment"] == _commitment(contract)

    print("\nGET_VERIFICATION RESULT:", json.dumps(result, indent=2))
