import { AxiosInstance } from "axios";
import { decodeBody } from "./encoding";
import { decodeEntities } from "./htmlText";
import { DocumentoProcesso } from "./types";

const DETAIL_PATH = "/pjeconsulta/ConsultaPublica/DetalheProcessoConsultaPublica/listView.seam";

/**
 * Abre la página de detalle de un proceso (el link "Ver Detalhes" de los
 * resultados) y devuelve el HTML decodificado. Esta página, a diferencia de
 * la vista completa del proceso, es accesible sin enviar el formulario de
 * "motivação" que exige el sitio para procesos con partes identificadas.
 */
export async function fetchProcessDetail(client: AxiosInstance, signedIdProcessoTrf: string): Promise<string> {
  const response = await client.get(DETAIL_PATH, {
    params: { signedIdProcessoTrf },
    headers: { Referer: "https://pje.trf5.jus.br/pjeconsulta/ConsultaPublica/listView.seam" },
  });
  return decodeBody(response);
}

/**
 * Extrae la lista de documentos/movimientos del proceso que tienen un
 * documento asociado navegable (los que abren "PopUpDocumentoBin").
 */
export function parseDocumentos(html: string): DocumentoProcesso[] {
  const regex =
    /documentoSemLoginHTML\.seam\?idProcessoDocumento=([a-f0-9]+)'\);[^"]*"[^>]*>((?:<span[^>]*>[^<]*<\/span>)+)<\/a>/g;

  const documentos: DocumentoProcesso[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const [, idProcessoDocumento, spansHtml] = match;
    const spans = [...spansHtml.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map((s) =>
      decodeEntities(s[1]).trim()
    );
    const data = spans[0] ?? "";
    const titulo = spans.slice(1).join(" ").replace(/^-\s*/, "").trim();
    documentos.push({ idProcessoDocumento, titulo: titulo || "documento", data });
  }
  return documentos;
}
