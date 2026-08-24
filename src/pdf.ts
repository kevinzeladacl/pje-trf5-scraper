import * as fs from "fs";
import { AxiosInstance } from "axios";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { decodeBody } from "./encoding";
import { htmlToText } from "./htmlText";
import { requestWithBackoff } from "./httpClient";

const REPORT_PATH = "/pjeconsulta/ConsultaPublica/DetalheProcessoConsultaPublica/reportPDF.seam";
const DOCUMENT_VIEW_PATH =
  "/pjeconsulta/ConsultaPublica/DetalheProcessoConsultaPublica/documentoSemLoginHTML.seam";

/**
 * Descarga el "Comprovante" del proceso: un PDF real (application/pdf)
 * generado por el propio PJE con el resumen del proceso y su movimentação
 * completa. Es el único PDF binario nativo expuesto por la consulta pública;
 * el resto de documentos del expediente se sirven como imágenes (ver
 * `downloadDocumentoAsPdf`).
 */
export async function downloadReportPdf(
  client: AxiosInstance,
  idProcessoTrf: string,
  destPath: string
): Promise<void> {
  const response = await requestWithBackoff(
    () =>
      client.get(REPORT_PATH, {
        params: { idProcessoTrf },
        headers: { Referer: "https://pje.trf5.jus.br/pjeconsulta/ConsultaPublica/listView.seam" },
      }),
    `comprovante ${idProcessoTrf}`
  );

  if (response.status !== 200) {
    throw new Error(`HTTP ${response.status} al descargar el comprovante de ${idProcessoTrf}`);
  }

  const contentType = String(response.headers?.["content-type"] ?? "");
  if (!contentType.includes("application/pdf")) {
    throw new Error(`Respuesta inesperada (${contentType}) al descargar el comprovante de ${idProcessoTrf}`);
  }

  fs.writeFileSync(destPath, Buffer.from(response.data));
}

/**
 * Los documentos individuales del expediente (petições, certidões,
 * decisões) se sirven en `documentoSemLoginHTML.seam` como una página HTML
 * con cada hoja del documento embebida como imagen JPEG en base64 (sin
 * exponer el PDF original). Reconstruimos un PDF real a partir de esas
 * imágenes para poder entregar "el PDF" de cada documento.
 */
export async function downloadDocumentoAsPdf(
  client: AxiosInstance,
  idProcessoDocumento: string,
  destPath: string
): Promise<void> {
  const response = await requestWithBackoff(
    () =>
      client.get(DOCUMENT_VIEW_PATH, {
        params: { idProcessoDocumento },
        headers: { Referer: "https://pje.trf5.jus.br/pjeconsulta/ConsultaPublica/listView.seam" },
      }),
    `documento ${idProcessoDocumento}`
  );

  if (response.status !== 200) {
    throw new Error(`HTTP ${response.status} al descargar el documento ${idProcessoDocumento}`);
  }

  const html = decodeBody(response);
  const images = [...html.matchAll(/data:image\/[a-zA-Z]*;base64,([A-Za-z0-9+/=]+)/g)].map(
    (m) => m[1]
  );

  const pdfDoc = await PDFDocument.create();

  if (images.length > 0) {
    // Documento digitalizado: cada página es una imagen (JPEG o PNG según el caso).
    for (const base64 of images) {
      const bytes = Buffer.from(base64, "base64");
      const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
      const image = isPng ? await pdfDoc.embedPng(bytes) : await pdfDoc.embedJpg(bytes);
      const page = pdfDoc.addPage([image.width, image.height]);
      page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
    }
  } else {
    // Documento nativo (certidão/decisão redactada en el propio sistema): no
    // trae imagen de página, sólo HTML. Reconstruimos el PDF a partir del
    // texto visible en vez de descartar el documento.
    await addTextPages(pdfDoc, htmlToText(html));
  }

  const pdfBytes = await pdfDoc.save();
  fs.writeFileSync(destPath, pdfBytes);
}

const PAGE_WIDTH = 595; // A4 @ 72dpi
const PAGE_HEIGHT = 842;
const MARGIN = 50;
const FONT_SIZE = 10;
const LINE_HEIGHT = 14;

async function addTextPages(pdfDoc: PDFDocument, text: string): Promise<void> {
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const maxWidth = PAGE_WIDTH - MARGIN * 2;
  const linesPerPage = Math.floor((PAGE_HEIGHT - MARGIN * 2) / LINE_HEIGHT);

  const wrapped = wrapLines(text, font, FONT_SIZE, maxWidth);

  let page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let cursorY = PAGE_HEIGHT - MARGIN;
  let lineCount = 0;

  for (const line of wrapped) {
    if (lineCount >= linesPerPage) {
      page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      cursorY = PAGE_HEIGHT - MARGIN;
      lineCount = 0;
    }
    page.drawText(sanitizeForFont(line), {
      x: MARGIN,
      y: cursorY,
      size: FONT_SIZE,
      font,
      color: rgb(0, 0, 0),
    });
    cursorY -= LINE_HEIGHT;
    lineCount++;
  }
}

/** WinAnsi (StandardFonts) no cubre todo Unicode; sustituimos lo no soportado. */
function sanitizeForFont(text: string): string {
  return text.replace(/[^\x00-\x7EÀ-ÿ°ºª]/g, "?");
}

function wrapLines(text: string, font: any, fontSize: number, maxWidth: number): string[] {
  const result: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (paragraph.length === 0) {
      result.push("");
      continue;
    }
    let current = "";
    for (const word of paragraph.split(" ")) {
      const candidate = current ? `${current} ${word}` : word;
      const width = font.widthOfTextAtSize(sanitizeForFont(candidate), fontSize);
      if (width > maxWidth && current) {
        result.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) result.push(current);
  }
  return result;
}
