import json

import pytest
from gltest import get_contract_factory
from gltest.assertions import tx_execution_succeeded


PROJECT = "GenLayer"
WEBSITE = "https://www.genlayer.com"


@pytest.mark.integration
def test_register_and_get_project():
    factory = get_contract_factory("Web3Research")
    contract = factory.deploy()

    add_result = contract.register_project(
        args=[PROJECT, WEBSITE, "[]"]
    ).transact()

    assert tx_execution_succeeded(add_result)

    result = json.loads(contract.get_project(args=[PROJECT]).call())

    assert result["name"] == PROJECT
    assert result["website"] == WEBSITE


@pytest.mark.integration
def test_verify_project_claim():
    factory = get_contract_factory("Web3Research")
    contract = factory.deploy()

    add_result = contract.register_project(
        args=[PROJECT, WEBSITE, "[]"]
    ).transact()

    assert tx_execution_succeeded(add_result)

    commitment = json.loads(
        contract.get_project(args=[PROJECT]).call()
    )["evidence_commitment"]

    verify_result = contract.verify_project_claim(
        args=[
            PROJECT,
            "CLAIM_VERIFICATION",
            "Technology & Product",
            "GenLayer enables smart contracts to interact with web data.",
            "Official GenLayer website evidence stating that smart contracts can interact with web data.",
            "",
            commitment,
        ]
    ).transact()

    assert tx_execution_succeeded(verify_result)

    result = contract.get_verification(args=[PROJECT]).call()

    assert result
