import { NextResponse } from "next/server";
import PDFParser from "pdf2json";
import mammoth from "mammoth";

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "No file uploaded." },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const type = file.type;
    const name = file.name.toLowerCase();

    let text = "";

    if (type === "application/pdf" || name.endsWith(".pdf")) {
      const parser = new PDFParser();

      const pdfData = await new Promise<{
        Pages: Array<{
          Texts: Array<{
            R: Array<{
              T: string;
            }>;
          }>;
        }>;
      }>((resolve, reject) => {
        parser.on("pdfParser_dataReady", (data) => {
          resolve(data);
        });

        parser.on("pdfParser_dataError", (error) => {
          reject(
            error instanceof Error
              ? error
              : new Error(
                  "parserError" in error
                    ? error.parserError.message
                    : String(error)
                )
          );
        });

        parser.parseBuffer(buffer);
      });

      const pages = pdfData.Pages.map((page) =>
        page.Texts.map((item) =>
          item.R.map((run) => {
            try {
              return decodeURIComponent(run.T);
            } catch {
              return run.T;
            }
          }).join("")
        ).join(" ")
      );

      text = pages.join("\n\n");
    } else if (
      type ===
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
      name.endsWith(".docx")
    ) {
      const result = await mammoth.extractRawText({ buffer });
      text = result.value;
    } else {
      return NextResponse.json(
        { error: "Only PDF and DOCX files are supported." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      filename: file.name,
      type,
      characters: text.length,
      text: text.trim(),
    });
  } catch (error) {
    console.error("Evidence extraction failed:", error);

    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}