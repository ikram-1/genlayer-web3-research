"use client";

import { useEffect, useState } from "react";
import {
  connectMetaMask,
  getContractAddress,
  getStudioProxyUrl,
  getEthereumProvider,
} from "@/lib/genlayer/client";
import Web3Research from "@/lib/contracts/Web3Research";
import { parseVerificationResult } from "@/lib/verification/parser";
import { OPERATION_OPTIONS, CLAIM_CATEGORIES, INVESTIGATION_TYPES } from "@/lib/verification/categories";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";

export default function Home() {
  const [walletAddress, setWalletAddress] = useState("");
  const [projectName, setProjectName] = useState("");
  const [website, setWebsite] = useState("");
  const [evidenceUrls, setEvidenceUrls] = useState("");
  const [claim, setClaim] = useState("");
  const [requiredEvidence, setRequiredEvidence] = useState("");
  const [operation, setOperation] = useState("CLAIM_VERIFICATION");
  const [claimType, setClaimType] = useState("Technology & Product");
  const [investigationType, setInvestigationType] = useState("Unknown");
  const [evidenceSummary, setEvidenceSummary] = useState("");
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [extractedEvidence, setExtractedEvidence] = useState("");
  const [savedProject, setSavedProject] = useState("");
  const [researchResult, setResearchResult] = useState("");
  const [loading, setLoading] = useState(false);
  const [pendingProject, setPendingProject] = useState<{
  name: string;
  website: string;
  evidenceUrls: string[];
} | null>(null);
useEffect(() => {
  const pending = sessionStorage.getItem("genlayer_pending_project");

  if (!pending) return;

  try {
    const project = JSON.parse(pending);

    if (project?.name && project?.website) {
      setProjectName(project.name);
      setWebsite(project.website);
      if (Array.isArray(project.evidenceUrls)) {
        setEvidenceUrls(project.evidenceUrls.join("\n"));
      }
      setPendingProject(project);
    }
  } catch {
    sessionStorage.removeItem("genlayer_pending_project");
  }
}, []);

  const [tokenName, setTokenName] = useState("");
  const [tokenSymbol, setTokenSymbol] = useState("");
  const [tokenResult, setTokenResult] = useState("");
  const [showTokenExplorer, setShowTokenExplorer] = useState(false);
  const [tokenHistory, setTokenHistory] = useState<any[]>([]);

  const contract = walletAddress
    ? new Web3Research(
        getContractAddress(),
        walletAddress,
        getStudioProxyUrl(),
        getEthereumProvider() as any
      )
    : null;

  async function addProject() {
    if (!projectName || !website || !contract) {
      alert("Please connect your wallet and enter the project details.");
      return;
    }

    const urls = evidenceUrls
      .split(/[\n,]+/)
      .map((u) => u.trim())
      .filter(Boolean);

    try {
      setLoading(true);

      const existing = await contract.getProjectRecord(projectName);
      if (existing) {
        alert(
          `Project "${projectName}" is already registered. Use Verify Claim instead.`
        );
        return;
      }

      setPendingProject({
  name: projectName,
  website,
  evidenceUrls: urls,
});
sessionStorage.setItem(
  "genlayer_pending_project",
  JSON.stringify({
    name: projectName,
    website,
    evidenceUrls: urls,
  })
);

      const feeEstimate = await contract.estimateRegisterProjectFees(
        projectName,
        website,
        urls,
        "standard"
      );

      await contract.registerProject(
        projectName,
        website,
        urls,
        feeEstimate
      );

      setSavedProject(`${projectName} - ${website}`);
      sessionStorage.removeItem("genlayer_pending_project");
      setPendingProject(null);
    } catch (error) {
      console.error(error);
      alert(error instanceof Error ? `Failed to add project: ${error.message}` : `Failed to add project: ${String(error)}`);
    } finally {
      setLoading(false);
    }
  }

  async function getVerification() {
    if (!projectName || !contract) {
      alert("Please enter the project name and connect your wallet.");
      return;
    }

    try {
      setLoading(true);

      const verification =
        await contract.getVerification(projectName);

      console.log(
        "GET VERIFICATION RESULT:",
        verification
      );

      setResearchResult(verification);
    } catch (error: any) {
      console.error(
        "GET VERIFICATION ERROR:",
        error
      );

      alert(
        error?.message ||
          "Failed to get verification result. Check the browser console."
      );
    } finally {
      setLoading(false);
    }
  }

  async function extractEvidenceFile(file: File) {
    try {
      setEvidenceFile(file);

      const formData = new FormData();
      formData.append("file", file);

      const response = await fetch("/api/evidence", {
        method: "POST",
        body: formData,
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to extract document.");
      }

      setExtractedEvidence(data.text || "");
    } catch (error) {
      console.error(error);
      alert(
        error instanceof Error
          ? `Document extraction failed: ${error.message}`
          : `Document extraction failed: ${String(error)}`
      );
    }
  }
  async function verifyProjectClaim() {
    if (
      !projectName ||
      !claim ||
      !requiredEvidence ||
      !contract
    ) {
      alert(
        "Please enter the project name, claim, required evidence, and connect your wallet."
      );
      return;
    }

    try {
      setLoading(true);
      setResearchResult("");

      const documentEvidence = extractedEvidence
        ? `Uploaded document: ${evidenceFile?.name || "evidence document"}.
Extracted evidence:
${extractedEvidence.slice(0, 12000)}`
        : "";

      const combinedEvidence = [
        evidenceSummary || requiredEvidence,
        documentEvidence,
        operation !== "CLAIM_VERIFICATION"
          ? `Investigation Type: ${investigationType}.`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      // The contract binds verification to the registered project identity
      // and its immutable evidence commitment.
      const projectRecord = await contract.getProjectRecord(projectName);

      if (!projectRecord) {
        throw new Error(
          "Project is not registered. Register the project first."
        );
      }

      if (
        walletAddress &&
        projectRecord.owner.toLowerCase() !==
          walletAddress.toLowerCase()
      ) {
        throw new Error(
          "Only the wallet that registered this project can request verification."
        );
      }

      const receipt =
        await contract.verifyProjectClaim(
          projectName,
          operation,
          claimType,
          claim,
          requiredEvidence,
          combinedEvidence,
          projectRecord.evidence_commitment
        );

      console.log(
        "VERIFICATION SUCCESS:",
        receipt
      );

      setResearchResult(
        "Verification transaction completed successfully. Click Get Verification to load the validator verdict."
      );
    } catch (error: any) {
      console.error(
        "VERIFICATION ERROR:",
        error
      );

      const message =
        error?.message ||
        "Verification transaction failed.";

      if (message.includes("WEBSITE_ACCESS_DENIED")) {
        alert(
          "Website Access Denied\n\nThe project's website is blocking GenLayer's web renderer."
        );
      } else if (
        message.includes("WEBSITE_NOT_FOUND")
      ) {
        alert(
          "Website Not Found\n\nThe project's website returned HTTP 404. Please check the URL."
        );
      } else if (
        message.includes("WEBSITE_SERVER_ERROR")
      ) {
        alert(
          "Website Server Error\n\nThe project's website returned a server error."
        );
      } else if (
        message.includes("WEBSITE_UNREACHABLE")
      ) {
        alert(
          "Website Unreachable\n\nThe project's website could not be reached."
        );
      } else {
        alert(message);
      }
    } finally {
      setLoading(false);
    }
  }

  async function exploreToken() {
    if (!tokenName || !tokenSymbol) {
      return;
    }

    try {
      setTokenResult("Loading live token data...");

      const response = await fetch(
        `/api/token?symbol=${tokenSymbol.toUpperCase()}`
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data?.error ||
            "Token data request failed."
        );
      }

      if (!data.found) {
        throw new Error(
          data.message ||
            "Token market data is currently unavailable."
        );
      }

      const token = data.token;

      setTokenHistory(
        (data.history || []).map(
          (item: any) => ({
            date: new Date(
              item.timestamp
            ).toLocaleDateString(
              "en-US",
              {
                month: "short",
                day: "numeric",
              }
            ),
            price:
              item.quote?.USD?.price ??
              null,
          })
        )
      );

      if (!token) {
        throw new Error(
          "Token data not available."
        );
      }

      const quote = token.quote?.USD;

      setTokenResult(
        `Token: ${token.name}
Symbol: ${token.symbol}
Rank: #${token.cmc_rank ?? "N/A"}
Current Price: $${
          quote?.price?.toFixed(6) ?? "N/A"
        }
24h Change: ${
          quote?.percent_change_24h?.toFixed(2) ??
          "N/A"
        }%
Market Cap: $${
          quote?.market_cap?.toLocaleString() ??
          "N/A"
        }
24h Volume: $${
          quote?.volume_24h?.toLocaleString() ??
          "N/A"
        }`
      );
    } catch (error) {
      console.error(
        "Token Explorer Error:",
        error
      );

      setTokenResult(
        error instanceof Error
          ? error.message
          : "Unable to fetch live token data."
      );
    }
  }

  return (
    <main className="min-h-screen bg-[#050509] text-white">
      {/* Header */}
      <header className="border-b border-white/10">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-purple-600 font-bold">
              G
            </div>

            <div>
              <h1 className="text-lg font-bold">
                GenLayer
              </h1>

              <p className="text-xs text-gray-400">
                Web3 Research
              </p>
            </div>
          </div>

          <button
            onClick={async () => {
              try {
                const address =
                  await connectMetaMask();

                setWalletAddress(address);
              } catch (error) {
                console.error(error);
                alert(error instanceof Error ? `Wallet connection failed: ${error.message}` : `Wallet connection failed: ${String(error)}`);
              }
            }}
            className="rounded-lg border border-purple-500/40 bg-purple-600/20 px-5 py-2 text-sm font-medium text-purple-200 transition hover:bg-purple-600/30"
          >
            {walletAddress
              ? `${walletAddress.slice(
                  0,
                  6
                )}...${walletAddress.slice(-4)}`
              : "Connect Wallet"}
          </button>
        </div>
      </header>

      {/* Hero */}
      <section className="mx-auto max-w-6xl px-6 pb-12 pt-16 text-center">
        <div className="mx-auto max-w-3xl">
          <p className="mb-4 text-sm font-semibold uppercase tracking-[0.25em] text-purple-400">
            Intelligent Contract Demo
          </p>

          <h2 className="text-5xl font-bold tracking-tight">
            Web3 Project Verification
          </h2>

          <p className="mx-auto mt-5 max-w-2xl text-lg leading-8 text-gray-400">
            Submit a specific Web3 project claim and
            let GenLayer validators verify it using
            evidence from the project's official website.
          </p>
        </div>
      </section>

      {/* Research Card */}
      <section className="mx-auto max-w-3xl px-6">
        <div className="rounded-2xl border border-white/10 bg-[#0d0d18] p-8 shadow-2xl">
          <h3 className="text-2xl font-semibold">
            {OPERATION_OPTIONS.find((option) => option.value === operation)?.label || "Verify a Web3 Project Claim"}
          </h3>

          <p className="mt-2 text-sm text-gray-400">
            {OPERATION_OPTIONS.find((option) => option.value === operation)?.description || "Enter the project details and evidence required for verification."}
          </p>

          <div className="mt-8 space-y-5">
            {/* Operation */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-300">
                Verification Operation
              </label>

              <select
                value={operation}
                onChange={(e) => setOperation(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-white outline-none transition focus:border-purple-500"
              >
                {OPERATION_OPTIONS.map((option) => (
                  <option
                    key={option.value}
                    value={option.value}
                    className="bg-[#0d0d18]"
                  >
                    {option.label}
                  </option>
                ))}
              </select>

              <p className="mt-2 text-xs text-gray-500">
                {OPERATION_OPTIONS.find(
                  (option) => option.value === operation
                )?.description}
              </p>
            </div>

            {/* Investigation Type */}
            {(operation === "SECURITY_INCIDENT" ||
              operation === "SCAM_INVESTIGATION" ||
              operation === "FAILURE_INVESTIGATION") && (
              <div>
                <label className="mb-2 block text-sm font-medium text-gray-300">
                  Investigation Type
                </label>

                <select
                  value={investigationType}
                  onChange={(e) =>
                    setInvestigationType(e.target.value)
                  }
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-white outline-none transition focus:border-purple-500"
                >
                  {INVESTIGATION_TYPES.map((type) => (
                    <option
                      key={type}
                      value={type}
                      className="bg-[#0d0d18]"
                    >
                      {type}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Claim Type */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-300">
                Evidence / Claim Category
              </label>

              <select
                value={claimType}
                onChange={(e) => setClaimType(e.target.value)}
                className="w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-white outline-none transition focus:border-purple-500"
              >
                {CLAIM_CATEGORIES.map((category) => (
                  <option
                    key={category}
                    value={category}
                    className="bg-[#0d0d18]"
                  >
                    {category}
                  </option>
                ))}
              </select>
            </div>

            {/* Evidence Document */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-300">
                Documents (Optional)
              </label>

              <p className="mb-3 text-xs leading-5 text-gray-500">Upload supporting documents if available. If you don't have a document, provide evidence below.</p>

              <input
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) extractEvidenceFile(file);
                }}
                className="w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-sm text-gray-300"
              />

              {evidenceFile && (
                <p className="mt-2 text-xs text-gray-400">
                  Selected: {evidenceFile.name}
                </p>
              )}

              {extractedEvidence && (
                <p className="mt-2 text-xs text-green-400">
                  Document text extracted successfully.
                </p>
              )}
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-300">
                Evidence
              </label>
              <textarea
                value={evidenceSummary}
                onChange={(e) => setEvidenceSummary(e.target.value)}
                placeholder="Enter a URL, source, or supporting details..."
                className="min-h-[110px] w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-white outline-none transition focus:border-purple-500"
              />
            </div>
            {/* Project Name */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-300">
                Project Name
              </label>

              <input
                type="text"
                value={projectName}
                onChange={(e) =>
                  setProjectName(
                    e.target.value
                  )
                }
                placeholder="e.g. GenLayer"
                className="w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-white outline-none transition focus:border-purple-500"
              />
            </div>

            {/* Website */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-300">
                Official Website
              </label>

              <input
                type="url"
                value={website}
                onChange={(e) =>
                  setWebsite(e.target.value)
                }
                placeholder="https://www.genlayer.com"
                className="w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-white outline-none transition focus:border-purple-500"
              />
            </div>

            {/* Supporting Evidence URLs */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-300">
                Supporting Evidence URLs
              </label>

              <textarea
                value={evidenceUrls}
                onChange={(e) =>
                  setEvidenceUrls(e.target.value)
                }
                placeholder={"One evidence URL per line.\nThese are fetched and verified on-chain during verification."}
                className="min-h-[90px] w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-white outline-none transition focus:border-purple-500"
              />

              <p className="mt-2 text-xs text-gray-500">
                Optional. Registered once with the project and immutable
                afterwards — validators retrieve this evidence directly.
              </p>
            </div>

            {/* Claim */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-300">
                {operation === "SECURITY_INCIDENT" ? "Incident / Security Claim" : operation === "SCAM_INVESTIGATION" ? "Suspicious Claim / Activity" : operation === "FAILURE_INVESTIGATION" ? "Failure Claim" : operation === "AIRDROP_VERIFICATION" ? "Airdrop Claim" : operation === "NFT_VERIFICATION" ? "NFT Claim" : operation === "ONCHAIN_VERIFICATION" ? "Onchain Claim" : "Claim to Verify"}
              </label>

              <textarea
                value={claim}
                onChange={(e) =>
                  setClaim(e.target.value)
                }
                placeholder={operation === "SECURITY_INCIDENT" ? "Example: The project experienced a bridge exploit that affected user funds." : operation === "SCAM_INVESTIGATION" ? "Example: The project may have removed liquidity after collecting user funds." : operation === "FAILURE_INVESTIGATION" ? "Example: The project shut down after failing to deliver its stated product." : operation === "AIRDROP_VERIFICATION" ? "Example: The project announced an airdrop for users meeting specific eligibility criteria." : operation === "NFT_VERIFICATION" ? "Example: This NFT collection is the official collection deployed by the project." : operation === "ONCHAIN_VERIFICATION" ? "Example: The token contract ownership was transferred to a multisig address." : "Example: This project operates as an Ethereum-compatible Layer 2."}
                className="min-h-[110px] w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-white outline-none transition focus:border-purple-500"
              />
            </div>

            {/* Required Evidence */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-300">
                Required Evidence
              </label>

              <textarea
                value={requiredEvidence}
                onChange={(e) =>
                  setRequiredEvidence(
                    e.target.value
                  )
                }
                placeholder={operation === "SECURITY_INCIDENT" ? "Example: Incident timeline, official incident report, affected contracts, and onchain evidence." : operation === "SCAM_INVESTIGATION" ? "Example: Official statements, transaction evidence, liquidity movements, and independent corroboration." : operation === "FAILURE_INVESTIGATION" ? "Example: Official announcements, project timeline, shutdown evidence, and independent reporting." : operation === "AIRDROP_VERIFICATION" ? "Example: Official eligibility rules, snapshot information, allocation details, claim contract, and official announcement." : operation === "NFT_VERIFICATION" ? "Example: Official collection contract, metadata, creator information, supply, and marketplace evidence." : operation === "ONCHAIN_VERIFICATION" ? "Example: Contract address, ownership records, token supply, relevant transactions, and wallet activity." : "Example: Official technical documentation describing the Layer 2 architecture and Ethereum compatibility."}
                className="min-h-[110px] w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-white outline-none transition focus:border-purple-500"
              />
            </div>

            {/* Buttons */}
            <div className="grid gap-3 pt-2 sm:grid-cols-3">
              {/* Add Project */}
              <button
                onClick={addProject}
                disabled={
                  !projectName ||
                  !website ||
                  !walletAddress ||
                  loading
                }
                className="group rounded-xl bg-purple-600 px-5 py-3.5 font-semibold text-white shadow-lg shadow-purple-950/20 transition-all duration-200 hover:-translate-y-0.5 hover:bg-purple-500 hover:shadow-purple-500/20 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0"
              >
                <span className="flex items-center justify-center gap-2">
                  <span>+</span>
                  Add Project
                </span>
              </button>

              {/* Verify Claim */}
              <button
                onClick={
                  verifyProjectClaim
                }
                disabled={
                  !projectName ||
                  !claim ||
                  !requiredEvidence ||
                  !walletAddress ||
                  loading
                }
                className="group rounded-xl border border-purple-400/30 bg-purple-500/10 px-5 py-3.5 font-semibold text-purple-200 transition-all duration-200 hover:-translate-y-0.5 hover:border-purple-400/50 hover:bg-purple-500/20 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0"
              >
                <span className="flex items-center justify-center gap-2">
                  <span>AI</span>
                  {loading
                    ? "Verifying..."
                    : "Verify Claim"}
                </span>
              </button>

              {/* Get Verification */}
              <button
                onClick={
                  getVerification
                }
                disabled={
                  !projectName ||
                  !walletAddress ||
                  loading
                }
                className="group rounded-xl border border-blue-400/30 bg-blue-500/10 px-5 py-3.5 font-semibold text-blue-200 transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-400/50 hover:bg-blue-500/20 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0"
              >
                <span className="flex items-center justify-center gap-2">
                  <span>Result</span>
                  Get Verification
                </span>
              </button>
            </div>

            {/* Research Progress */}
            {loading && (
              <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between text-xs text-purple-300/80">
                  <span>
                    Verification in progress...
                  </span>

                  <span>
                    Processing
                  </span>
                </div>

                <div className="h-2 w-full overflow-hidden rounded-full bg-purple-500/10">
                  <div className="h-full w-1/3 animate-[progress_1.5s_ease-in-out_infinite] rounded-full bg-purple-400" />
                </div>

                <p className="text-xs text-purple-300/60">
                  GenLayer validators are analyzing
                  the official website and reaching
                  consensus...
                </p>
              </div>
            )}
          </div>

          {/* Saved Project */}
          {savedProject && (
            <div className="mt-8 rounded-xl border border-green-500/20 bg-green-500/5 p-5">
              <p className="text-xs font-semibold uppercase tracking-wider text-green-400">
                Project Saved
              </p>

              <p className="mt-2 text-sm text-gray-200">
                {savedProject}
              </p>
            </div>
          )}

          {/* Verification Result */}
{researchResult && (
  <div className="mt-6 overflow-hidden rounded-2xl border border-purple-500/20 bg-gradient-to-br from-purple-500/10 via-[#0d0d18] to-blue-500/5 shadow-lg shadow-purple-950/20">
    {/* Header */}
    <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-purple-500/15 text-lg">
          V
        </div>

        <div>
          <p className="text-sm font-semibold text-white">
            Verification Result
          </p>

          <p className="text-xs text-gray-500">
            Verified through GenLayer
          </p>
        </div>
      </div>

      <span className="rounded-full border border-blue-500/20 bg-blue-500/10 px-3 py-1 text-[11px] font-medium text-blue-300">
        Onchain
      </span>
    </div>

    <div className="px-5 py-5">
      {/* Project */}
      <div className="mb-5 rounded-xl border border-white/5 bg-black/20 px-4 py-3">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-purple-400">
          Project
        </p>

        <p className="mt-1 text-sm font-medium text-white">
          {projectName}
        </p>

        {website && (
          <p className="mt-1 break-all text-xs text-gray-500">
            {website}
          </p>
        )}
      </div>

      {(() => {
        const data = parseVerificationResult(
          researchResult,
          claim
        );

        if (!data) {
          return (
            <div className="rounded-xl border border-red-500/20 bg-red-500/5 p-4">
              <p className="text-sm text-red-300">
                Unable to parse the verification result.
              </p>
            </div>
          );
        }

        const statusConfig = {
          VERIFIED: {
            label: "VERIFIED",
            icon: "?",
            className:
              "border-green-500/30 bg-green-500/10 text-green-300",
          },
          REJECTED: {
            label: "REJECTED",
            icon: "?",
            className:
              "border-red-500/30 bg-red-500/10 text-red-300",
          },
          INSUFFICIENT_EVIDENCE: {
            label: "INSUFFICIENT EVIDENCE",
            icon: "!",
            className:
              "border-yellow-500/30 bg-yellow-500/10 text-yellow-300",
          },
          CONFLICTING_EVIDENCE: {
            label: "CONFLICTING EVIDENCE",
            icon: "!",
            className:
              "border-orange-500/30 bg-orange-500/10 text-orange-300",
          },
        } as const;

        const config = statusConfig[data.status];

        return (
          <div className="space-y-6">
            {/* Status */}
            <div
              className={`rounded-2xl border p-5 ${config.className}`}
            >
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider opacity-70">
                    Validator Status
                  </p>

                  <h3 className="mt-1 text-2xl font-bold">
                    {config.label}
                  </h3>
                </div>

                <div className="flex h-12 w-12 items-center justify-center rounded-full border border-current text-2xl font-bold">
                  {config.icon}
                </div>
              </div>
            </div>

            {/* Claim */}
            <div>
              <h4 className="mb-2 text-lg font-semibold text-white">
                Claim
              </h4>

              <div className="rounded-xl border border-white/10 bg-black/20 p-4">
                <p className="text-sm leading-7 text-gray-300">
                  {data.claim || "No claim returned."}
                </p>
              </div>
            </div>

            {/* Investigation Type */}
            {(operation === "SECURITY_INCIDENT" ||
              operation === "SCAM_INVESTIGATION" ||
              operation === "FAILURE_INVESTIGATION") && (
              <div>
                <label className="mb-2 block text-sm font-medium text-gray-300">
                  Investigation Type
                </label>

                <select
                  value={investigationType}
                  onChange={(e) =>
                    setInvestigationType(e.target.value)
                  }
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-white outline-none transition focus:border-purple-500"
                >
                  {INVESTIGATION_TYPES.map((type) => (
                    <option
                      key={type}
                      value={type}
                      className="bg-[#0d0d18]"
                    >
                      {type}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Claim Type */}
            {data.claim_type && (
              <div>
                <h4 className="mb-2 text-lg font-semibold text-white">
                  Claim Type
                </h4>

                <span className="inline-flex rounded-full border border-purple-500/20 bg-purple-500/10 px-3 py-1.5 text-xs font-medium text-purple-300">
                  {data.claim_type}
                </span>
              </div>
            )}

            {/* Evidence Checked */}
            {data.evidence_checked.length > 0 && (
              <div>
                <h4 className="mb-2 text-lg font-semibold text-white">
                  Evidence Checked
                </h4>

                <div className="space-y-2">
                  {data.evidence_checked.map(
                    (item, index) => (
                      <div
                        key={`checked-${index}`}
                        className="rounded-xl border border-white/10 bg-black/20 p-4"
                      >
                        <p className="text-sm leading-6 text-gray-300">
                          {item}
                        </p>
                      </div>
                    )
                  )}
                </div>
              </div>
            )}

            {/* Evidence Found */}
            {data.evidence_found.length > 0 && (
              <div>
                <h4 className="mb-2 text-lg font-semibold text-white">
                  Evidence Found
                </h4>

                <div className="space-y-2">
                  {data.evidence_found.map(
                    (item, index) => (
                      <div
                        key={`found-${index}`}
                        className="rounded-xl border border-blue-500/20 bg-blue-500/5 p-4"
                      >
                        <p className="text-sm leading-7 text-gray-300">
                          {item}
                        </p>
                      </div>
                    )
                  )}
                </div>
              </div>
            )}

            {/* Conflicts */}
            {data.conflicts.length > 0 && (
              <div>
                <h4 className="mb-2 text-lg font-semibold text-white">
                  Conflicts & Nuances
                </h4>

                <div className="space-y-2">
                  {data.conflicts.map(
                    (item, index) => (
                      <div
                        key={`conflict-${index}`}
                        className="rounded-xl border border-orange-500/20 bg-orange-500/5 p-4"
                      >
                        <p className="text-sm leading-7 text-orange-100/80">
                          {item}
                        </p>
                      </div>
                    )
                  )}
                </div>
              </div>
            )}

            {/* Analysis */}
            {data.analysis && (
              <div>
                <h4 className="mb-2 text-lg font-semibold text-white">
                  Analysis
                </h4>

                <div className="rounded-xl border border-purple-500/20 bg-purple-500/5 p-4">
                  <p className="text-sm leading-7 text-gray-300">
                    {data.analysis}
                  </p>
                </div>
              </div>
            )}

            {/* Reason */}
            {data.reason && (
              <div>
                <h4 className="mb-2 text-lg font-semibold text-white">
                  Why This Decision Was Made
                </h4>

                <div className="rounded-xl border border-purple-500/20 bg-purple-500/5 p-4">
                  <p className="text-sm leading-7 text-gray-300">
                    {data.reason}
                  </p>
                </div>
              </div>
            )}

            {/* Timeline */}
            {data.timeline.length > 0 && (
              <div>
                <h4 className="mb-2 text-lg font-semibold text-white">
                  Timeline
                </h4>

                <div className="space-y-3">
                  {data.timeline.map(
                    (item, index) => (
                      <div
                        key={`timeline-${index}`}
                        className="rounded-xl border border-white/10 bg-black/20 p-4"
                      >
                        {item.date && (
                          <p className="text-xs font-semibold uppercase tracking-wider text-purple-400">
                            {item.date}
                          </p>
                        )}

                        <p className="mt-1 text-sm leading-6 text-gray-300">
                          {item.event || "Event"}
                        </p>
                      </div>
                    )
                  )}
                </div>
              </div>
            )}

            {/* Quality Summary */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-white/10 bg-white/5 p-4">
                <p className="text-xs text-gray-500">
                  Validator Confidence
                </p>

                <p className="mt-1 text-lg font-bold text-white">
                  {data.confidence}
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-white/5 p-4">
                <p className="text-xs text-gray-500">
                  Evidence Quality
                </p>

                <p className="mt-1 text-lg font-bold text-white">
                  {data.evidence_quality}
                </p>
              </div>
            </div>

            {/* Operation */}
            {data.operation && (
              <p className="text-xs text-gray-500">
                Operation: {data.operation}
              </p>
            )}
          </div>
        );
      })()}
    </div>
  </div>
)}

      {/* Token Explorer */}
      <section className="mx-auto max-w-3xl px-6 pb-4">
        <div className="mt-6 overflow-hidden rounded-2xl border border-yellow-500/20 bg-gradient-to-br from-yellow-500/10 via-[#0d0d18] to-orange-500/5 shadow-lg shadow-yellow-950/10">
          {/* Token Explorer Header */}
          <div className="border-b border-white/10 px-5 py-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-yellow-500/15 text-lg">
                  $
                </div>

                <div>
                  <p className="text-sm font-semibold text-white">
                    Token Explorer
                  </p>

                  <p className="mt-1 text-xs text-gray-500">
                    Live market data from CoinMarketCap
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={
                  exploreToken
                }
                disabled={
                  !tokenName ||
                  !tokenSymbol
                }
                className="rounded-lg border border-yellow-500/20 bg-yellow-500/10 px-3 py-2 text-xs font-medium text-yellow-300 transition hover:bg-yellow-500/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Refresh
              </button>
            </div>
          </div>

          <div className="space-y-5 px-5 py-5">
            {/* Token Name */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-300">
                Token / Coin Name
              </label>

              <input
                type="text"
                value={tokenName}
                onChange={(e) =>
                  setTokenName(
                    e.target.value
                  )
                }
                placeholder="e.g. GenLayer"
                className="w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-white outline-none transition focus:border-yellow-500"
              />
            </div>

            {/* Token Symbol */}
            <div>
              <label className="mb-2 block text-sm font-medium text-gray-300">
                Symbol
              </label>

              <input
                type="text"
                value={tokenSymbol}
                onChange={(e) =>
                  setTokenSymbol(
                    e.target.value
                  )
                }
                placeholder="e.g. GEN"
                className="w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-white outline-none transition focus:border-yellow-500"
              />
            </div>

            {/* Explore Button */}
            <button
              onClick={
                exploreToken
              }
              disabled={
                !tokenName ||
                !tokenSymbol
              }
              className="w-full rounded-xl border border-yellow-400/30 bg-yellow-500/10 px-5 py-3.5 font-semibold text-yellow-200 transition-all hover:-translate-y-0.5 hover:border-yellow-400/50 hover:bg-yellow-500/20 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span className="flex items-center justify-center gap-2">
                Search
                Explore Token
              </span>
            </button>

            {/* Token Result */}
            {tokenResult && (
              <div
                id="token-explorer"
                className="mt-6 overflow-hidden rounded-2xl border border-yellow-500/20 bg-black/20 p-5"
              >
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-yellow-400">
                  Token Explorer Result
                </p>

                <div className="mb-4">
                  <p className="text-xl font-bold text-white">
                    {tokenResult.match(
                      /Token: ([^\n]+)/
                    )?.[1] ??
                      "Token"}

                    <span className="ml-2 text-sm font-medium text-gray-400">
                      (
                      {tokenResult.match(
                        /Symbol: ([^\n]+)/
                      )?.[1] ??
                        "N/A"}
                      )
                    </span>
                  </p>

                  <p className="mt-1 text-xs text-gray-500">
                    Live market data from CoinMarketCap
                  </p>
                </div>

                <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  {/* Rank */}
                  <div className="min-w-0 rounded-xl border border-white/10 bg-white/5 p-4">
                    <p className="text-xs text-gray-500">
                      Rank
                    </p>

                    <p className="mt-1 break-words text-base font-bold text-white">
                      {tokenResult.match(
                        /Rank: #([^\n]+)/
                      )?.[1] ??
                        "N/A"}
                    </p>
                  </div>

                  {/* Price */}
                  <div className="min-w-0 rounded-xl border border-white/10 bg-white/5 p-4">
                    <p className="text-xs text-gray-500">
                      Price
                    </p>

                    <p className="mt-1 break-words text-base font-bold text-white">
                      {tokenResult.match(
                        /Current Price: \$([^\n]+)/
                      )?.[1]
                        ? `$${tokenResult.match(
                            /Current Price: \$([^\n]+)/
                          )?.[1]}`
                        : "N/A"}
                    </p>
                  </div>

                  {/* 24h Change */}
                  <div className="min-w-0 rounded-xl border border-white/10 bg-white/5 p-4">
                    <p className="text-xs text-gray-500">
                      24h Change
                    </p>

                    <p
                      className={`mt-1 text-base font-bold ${
                        (() => {
                          const change =
                            Number(
                              tokenResult.match(
                                /24h Change: (-?[\d.]+)/
                              )?.[1]
                            );

                          if (
                            change > 0
                          ) {
                            return "text-green-400";
                          }

                          if (
                            change < 0
                          ) {
                            return "text-red-400";
                          }

                          return "text-gray-300";
                        })()
                      }`}
                    >
                      {tokenResult.match(
                        /24h Change: ([^\n]+)/
                      )?.[1] ??
                        "N/A"}
                    </p>
                  </div>

                  {/* Market Cap */}
                  <div className="min-w-0 rounded-xl border border-white/10 bg-white/5 p-4">
                    <p className="text-xs text-gray-500">
                      Market Cap
                    </p>

                    <p className="mt-1 break-words text-base font-bold text-white">
                      {tokenResult.match(
                        /Market Cap: \$([^\n]+)/
                      )?.[1]
                        ? `$${tokenResult.match(
                            /Market Cap: \$([^\n]+)/
                          )?.[1]}`
                        : "N/A"}
                    </p>
                  </div>

                  {/* Volume */}
                  <div className="min-w-0 rounded-xl border border-white/10 bg-white/5 p-4">
                    <p className="text-xs text-gray-500">
                      24h Volume
                    </p>

                    <p className="mt-1 break-words text-base font-bold text-white">
                      {tokenResult.match(
                        /24h Volume: \$([^\n]+)/
                      )?.[1]
                        ? `$${tokenResult.match(
                            /24h Volume: \$([^\n]+)/
                          )?.[1]}`
                        : "N/A"}
                    </p>
                  </div>
                </div>

                {/* Price Chart */}
                {tokenHistory.length >
                  0 && (
                  <div className="mt-5 h-72 w-full">
                    <ResponsiveContainer
                      width="100%"
                      height="100%"
                    >
                      <LineChart
                        data={
                          tokenHistory
                        }
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                        />

                        <XAxis
                          dataKey="date"
                        />

                        <YAxis
                          tickFormatter={(
                            value
                          ) =>
                            `$${Number(
                              value
                            ).toFixed(
                              4
                            )}`
                          }
                          tick={{
                            fill: "#d1d5db",
                            fontSize: 12,
                          }}
                          width={65}
                        />

                        <Tooltip
                          contentStyle={{
                            backgroundColor:
                              "#111827",
                            border:
                              "1px solid #374151",
                            borderRadius:
                              "8px",
                            color:
                              "#f3f4f6",
                          }}
                          labelStyle={{
                            color:
                              "#d1d5db",
                          }}
                          formatter={(
                            value: any
                          ) =>
                            `$${Number(
                              value
                            ).toFixed(
                              6
                            )}`
                          }
                        />

                        <Line
                          type="monotone"
                          dataKey="price"
                          stroke="#facc15"
                          strokeWidth={2}
                          dot={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section className="mx-auto max-w-6xl px-6 py-20">
        <h3 className="text-2xl font-bold">
          How It Works
        </h3>

        <div className="mt-8 grid gap-6 md:grid-cols-3">
          {/* Step 1 */}
          <div className="rounded-2xl border border-white/10 bg-[#0d0d18] p-6">
            <div className="text-2xl font-bold text-purple-400">
              01
            </div>

            <h4 className="mt-4 text-lg font-semibold">
              Submit Project & Claim
            </h4>

            <p className="mt-2 text-sm leading-6 text-gray-400">
              Submit a project, its official
              website, the claim to verify,
              and the evidence required to
              support that claim.
            </p>
          </div>

          {/* Step 2 */}
          <div className="rounded-2xl border border-white/10 bg-[#0d0d18] p-6">
            <div className="text-2xl font-bold text-purple-400">
              02
            </div>

            <h4 className="mt-4 text-lg font-semibold">
              Verify With GenLayer
            </h4>

            <p className="mt-2 text-sm leading-6 text-gray-400">
              GenLayer validators retrieve
              evidence from the official
              website and independently
              evaluate whether the submitted
              claim is supported, contradicted,
              or lacks sufficient evidence.
            </p>
          </div>

          {/* Step 3 */}
          <div className="rounded-2xl border border-white/10 bg-[#0d0d18] p-6">
            <div className="text-2xl font-bold text-purple-400">
              03
            </div>

            <h4 className="mt-4 text-lg font-semibold">
              Apply the Verdict
            </h4>

            <p className="mt-2 text-sm leading-6 text-gray-400">
              GenLayer validators reach
              consensus on the evidence-based
              verdict, which determines whether
              the claim is approved, flagged,
              or requires more evidence.
            </p>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-white/10 py-8 text-center">
        <p className="text-sm text-gray-500">
          Built with GenLayer Intelligent Contracts
        </p>
      </footer>
    </div>
    </section>
    </main>
  );
}






















