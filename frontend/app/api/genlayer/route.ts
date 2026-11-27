import { NextResponse } from "next/server";

const STUDIO_RPC_URL =
  process.env.GENLAYER_UPSTREAM_RPC_URL || "https://studio.genlayer.com/api";

export const maxDuration = 300;

export async function POST(request: Request) {
  const body = await request.text();

  let upstream: Response;
  try {
    upstream = await fetch(STUDIO_RPC_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
  } catch {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32603,
          message: "GenLayer RPC upstream unreachable",
        },
      },
      { status: 502 }
    );
  }

  const text = await upstream.text();

  return new NextResponse(text, {
    status: upstream.status,
    headers: {
      "Content-Type":
        upstream.headers.get("content-type") ?? "application/json",
    },
  });
}
