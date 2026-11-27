# Web3 Research — AI-Powered Onchain Research & Token Explorer

A GenLayer-powered Web3 research dApp that analyzes Web3 project websites through an Intelligent Contract and combines verified onchain research with live CoinMarketCap token market data.

## Overview

**Web3 Research** helps users quickly research Web3 projects from a single dashboard.

The application uses a **GenLayer Intelligent Contract** to perform decentralized web research and store the verified research result onchain. After the research result is retrieved, the application automatically opens a **Token Explorer** that displays live market information from CoinMarketCap along with a 30-day token price chart.

The goal is to combine:

- AI-powered Web3 research
- Onchain verification
- Web data analysis
- Live token market information
- A simple and user-friendly interface

## Key Features

### 🧠 AI-Powered Web3 Research

Enter a Web3 project name and website, then send the research request through the GenLayer Intelligent Contract.

The contract:

1. Accesses the project's website.
2. Extracts relevant web information.
3. Uses an LLM to analyze the information.
4. Applies GenLayer's equivalence principle.
5. Stores the verified research result onchain.

### 🔗 GenLayer Intelligent Contract

The research logic runs inside a Python Intelligent Contract.

Deployed contract (GenLayer Studio / studionet, chain 61999):

```text
0x468f7c584e584856Bb27b1BF4A7dAA9599CF5f72
```

Deployed with GenLayer CLI v0.40.1 from `contracts/web3_research.py`
(byte-identical to the committed source; verifiable via
`genlayer code 0x468f7c584e584856Bb27b1BF4A7dAA9599CF5f72` or
`gen_getContractCode` on `https://studio.genlayer.com/api`).

Live end-to-end verification on studionet:

```text
Verification tx:  0x9fc2a038092efdbb0c714bf743757f03c93d9dafecc8ff7be581c16e200a251b
Project:          Web3ResearchTest
Result:           VERIFIED (consensus: VALIDATOR_STATUS_AGREEMENT,
                  result_name: MAJORITY_AGREE, 3 AGREE / 2 IDLE of 5 validators)
Verification #2 archived onchain (index 2 of 2)
```

### 🔍 Verified Research Result

After the research transaction completes, users can retrieve the verified result from the Intelligent Contract.

The UI clearly separates the AI research result from the live token market data.

### 🪙 Token Explorer

After **Get Research**, the Token Explorer automatically appears.

It provides live CoinMarketCap data including:

- Token name
- Token symbol
- CoinMarketCap rank
- Current price
- 24-hour price change
- Market capitalization
- 24-hour trading volume

A **Refresh** button allows the user to request the latest market data again.

### 📈 30-Day Price Chart

The Token Explorer also retrieves historical daily market data from CoinMarketCap and displays the latest 30-day price history as an interactive line chart.

The chart includes:

- Daily price points
- Interactive tooltips
- Price formatting
- Responsive layout

## How It Works

```text
User enters Web3 project
        ↓
Research Project
        ↓
GenLayer Intelligent Contract
        ↓
Website analysis + LLM processing
        ↓
Equivalence Principle / Consensus
        ↓
Verified research stored onchain
        ↓
Get Research
        ↓
Token Explorer automatically appears
        ↓
CoinMarketCap live market data
        ↓
30-day price chart
```

## Verification Security Architecture

The verification flow is designed so that security is enforced by the
Intelligent Contract and the GenLayer execution model — never by the UI.

```text
register_project(name, website, evidence_urls)
        ↓
Immutable project identity + owner + evidence commitment
        ↓
verify_project_claim(name, ..., expected_evidence_commitment)
        ↓
Contract-side retrieval of website + registered evidence URLs
        ↓
Leader evaluates evidence → structured verdict
        ↓
Every validator independently re-fetches evidence and re-evaluates
        ↓
Validator approves only if its own status == leader status
        ↓
GenLayer majority consensus → verdict stored, bound to
project + evidence_commitment + verification_index
```

### Project Identity

- `register_project` is **one-shot**: a project name can never be
  re-registered or overwritten, by anyone, including the owner.
- The registering wallet (`gl.message.sender_address`) is stored as the
  project `owner`.
- `verify_project_claim` reverts unless the caller **is** the owner, so a
  third party cannot spend verification on — or against — someone else's
  project identity.
- There is no update/setter for `website` or `evidence_urls`; the
  registered evidence reference is immutable for the lifetime of the
  project.

### Evidence

- At registration the caller supplies the project `website` plus a JSON
  array of supporting `evidence_urls` (max 8, http(s) only). The contract
  canonicalizes the URL set (sorted, deduplicated) and stores it.
- An `evidence_commitment` — `keccak256(website + canonical_url_set)` — is
  computed and stored onchain.
- At verification time the **contract itself** fetches every registered
  source via `gl.nondet.web` (`render` for the website, `get` for evidence
  URLs). Callers cannot pass evidence content or URLs at verification
  time; `applicant_notes` is explicitly labeled untrusted context.
- `verify_project_claim` requires the caller to present
  `expected_evidence_commitment`; any mismatch reverts, so evidence
  substitution is impossible.
- Unavailable sources (non-200, empty body, fetch failure) are recorded
  and, if no source succeeds, the verdict is deterministically
  `INSUFFICIENT_EVIDENCE` — never `VERIFIED`.

### Validator Consensus

- Evaluation runs inside `gl.vm.run_nondet(leader_fn, validator_fn)`.
- The **leader** retrieves the evidence and produces a JSON verdict.
- Each **validator** independently executes the *same* retrieval and LLM
  evaluation, then approves the leader's verdict **only if its own
  evaluation returns the exact same consequential `status`**
  (`VERIFIED`, `REJECTED`, `INSUFFICIENT_EVIDENCE`,
  `CONFLICTING_EVIDENCE`) and the verdict is bound to the same project and
  evidence commitment.
- GenLayer finalizes the transaction only when a **majority of validators
  approve**. If validators disagree on the status beyond that threshold,
  the transaction is rejected by the network and **no result is
  committed** — a disagreement can never silently become `VERIFIED`.
- A single validator cannot force a result: its vote only counts if its
  independent re-evaluation reproduces the leader's status, and one
  favorable vote is not a majority.

### Consequential Result

- The stored verdict JSON is produced inside the consensus block; the
  contract writes it to `verification_results` only after `run_nondet`
  returns, i.e. only after majority validator agreement.
- The contract — not the model — injects the binding fields:
  `project`, `evidence_commitment`, `verification_index`,
  `evidence_sources_fetched/failed`, and `consensus`.
- Every verdict is also archived under `name:verification_index`, so
  historical results remain bound to the exact project, evidence set, and
  request that produced them (replay/stale-result safe).

### Security

| Attack | Prevented by |
|---|---|
| Replace another project's website/evidence | One-shot registration; no mutators |
| Register a conflicting identity | Name uniqueness enforced onchain |
| Verify against someone else's project | Owner check via `gl.message.sender_address` |
| Substitute evidence at verify time | `evidence_commitment` must match stored value |
| Inject fake evidence content | Evidence is fetched contract-side only |
| Missing/unreachable evidence → verified | Deterministic `INSUFFICIENT_EVIDENCE` |
| Malformed model status → verified | Status whitelist normalization |
| Single-validator manipulation | Majority-of-validators agreement required |
| Validator disagreement → verified | Transaction rejected; nothing stored |
| Replay old result for new evidence | Verdict bound to commitment + request index |

## Architecture

```text
                    ┌─────────────────────┐
                    │      Next.js UI     │
                    │   Web3 Research     │
                    └──────────┬──────────┘
                               │
                     Web3 / Contract Call
                               │
                               ▼
                 ┌─────────────────────────┐
                 │ GenLayer Intelligent     │
                 │ Contract                 │
                 │                         │
                 │ • Website Research      │
                 │ • LLM Analysis           │
                 │ • Equivalence Principle │
                 │ • Onchain Storage        │
                 └────────────┬────────────┘
                              │
                              ▼
                    Verified Research
                              │
                              ▼
                 ┌─────────────────────────┐
                 │     Token Explorer      │
                 │                         │
                 │ Next.js API Route       │
                 │        ↓                │
                 │ CoinMarketCap API       │
                 └────────────┬────────────┘
                              │
                              ▼
                   Live Token Market Data
                              │
                              ▼
                       30-Day Chart
```

## Project Structure

```text
genlayer-web3-research/
│
├── contracts/
│   └── web3_research.py
│
├── tests/
│   ├── direct/
│   │   └── test_web3_research.py
│   │
│   └── integration/
│       └── test_web3_research.py
│
├── frontend/
│   ├── app/
│   │   ├── api/
│   │   │   └── token/
│   │   │       └── route.ts
│   │   │
│   │   ├── globals.css
│   │   ├── page.tsx
│   │   └── layout.tsx
│   │
│   └── lib/
│       └── contracts/
│           └── Web3Research.ts
│
├── .gitignore
└── README.md
```

## Technology Stack

### Blockchain / Smart Contracts

- GenLayer
- Python Intelligent Contracts
- GenVM
- GenLayer Studio

### Frontend

- Next.js
- React
- TypeScript
- Tailwind CSS
- Recharts
- MetaMask

### Data

- CoinMarketCap API
- GenLayer web rendering
- LLM-powered analysis

### Testing

- pytest
- GenLayer direct mode
- GenLayer integration tests
- GenVM linter

## CMC API Security

The CoinMarketCap API key is **not exposed in the frontend**.

The application uses a server-side Next.js API route:

```text
frontend/app/api/token/route.ts
```

The flow is:

```text
Frontend
   ↓
/api/token?symbol=ASE
   ↓
Next.js Server Route
   ↓
CoinMarketCap API
   ↓
Market Data
   ↓
Frontend
```

The API key is stored in an environment variable and is excluded from Git using `.gitignore`.

No API credentials are included in this repository.

## Requirements

- Node.js
- Python 3.12+
- GenLayer CLI
- GenLayer Studio
- MetaMask
- CoinMarketCap API key for Token Explorer functionality

## Local Development

### 1. Clone the repository

```bash
git clone https://github.com/crainx25-stack/genlayer-web3-research.git
cd genlayer-web3-research
```

### 2. Install frontend dependencies

```bash
cd frontend
npm install
```

### 3. Configure environment variables

Create:

```text
frontend/.env.local
```

Add your CoinMarketCap API key:

```env
CMC_API_KEY=YOUR_CMC_API_KEY
```

Do not commit `.env.local` to GitHub.

### 4. Start the frontend

```bash
npm run dev
```

The application will be available at:

```text
http://localhost:3000
```

## Contract Testing

### Direct Tests

Run:

```bash
pytest tests/direct/ -v
```

Direct tests provide fast feedback without requiring a running Studio environment.

### Integration Tests

Run against GenLayer Studio:

```bash
gltest tests/integration/ -v -s
```

Integration tests verify the contract against GenLayer Studio.

#### Local simulator (glsim)

`glsim` (bundled with `genlayer-test`) runs real multi-validator consensus
locally without Docker:

```bash
glsim --port 4000 --validators 5 --no-browser   # terminal 1
gltest tests/integration/ -v -s                  # terminal 2
```

`tests/integration/test_web3_consensus_e2e.py` exercises the full
consensus path on glsim: contract-side evidence retrieval, independent
validator re-evaluation, majority agreement, and storage only after
consensus. Web/LLM nondeterminism is mocked per transaction via
`SimConfig`; the production contract is unchanged.

Known glsim limitation: `gl.eq_principle.strict_eq` cannot be replayed
across validator rotations (leader state mutations leak into the next
rotation), so the unrelated `FootballBets.resolve_bet` tests skip
automatically when glsim is detected and require real Studio/localnet.

### Contract Linting

Run:

```bash
genvm-lint check contracts/web3_research.py
```

Linting helps detect unsupported imports, nondeterministic behavior, invalid contract patterns, and other Intelligent Contract issues.

## Recommended Demo Flow

For a complete demonstration:

1. Open the Web3 Research dashboard.
2. Enter a Web3 project name.
3. Enter its website.
4. Click **Research Project**.
5. Wait for the GenLayer research transaction.
6. Click **Get Research**.
7. View the verified **AI Research Result**.
8. The **Token Explorer** automatically appears.
9. Review live token metrics.
10. Review the 30-day price chart.
11. Use **Refresh** to retrieve updated market data.

## Builder Program Highlights

This project demonstrates several GenLayer capabilities in one application:

- Intelligent Contract development
- Web access from an Intelligent Contract
- LLM-powered contract logic
- Equivalence-principle based verification
- Onchain research storage
- Next.js integration
- Wallet interaction through MetaMask
- External market-data integration
- Server-side API architecture
- Interactive market-data visualization
- Direct and integration testing

## Deployment

The verification contract was rebuilt after steward review (immutable
owner-bound project identity, contract-side evidence retrieval with an
on-chain evidence commitment, and explicit `gl.vm.run_nondet`
leader/validator consensus bound to the consequential result) and is
**deployed on studionet** at
`0x468f7c584e584856Bb27b1BF4A7dAA9599CF5f72`.

### Deploy

```bash
genlayer account unlock builder     # unlock keystore once
genlayer network                    # select studionet
genlayer deploy --contract contracts/web3_research.py
```

After deployment, update `NEXT_PUBLIC_CONTRACT_ADDRESS` in
`frontend/.env.local` with the new contract address.

### Previous deployment (superseded — old architecture)

```text
Contract:             0xd50bD58279aC735DB3c8A7A06579BB5b662Db989
Deployment tx:        0x5350b2e714d83c95f864c2a6bd56e616d47093ba2cff094a2d5284d10adf9a2c
Consensus result:     MAJORITY_AGREE
```

## Repository

GitHub:

https://github.com/ikram-1/genlayer-web3-research

## Future Improvements

Potential future improvements include:

- Historical ATH / ATL statistics when supported by the CoinMarketCap API plan
- More advanced token analytics
- Multiple token support per project
- Research history and project comparison
- Additional market indicators
- Improved research result formatting
- Production network deployment
- More comprehensive automated testing

## License

This project is licensed under the MIT License.