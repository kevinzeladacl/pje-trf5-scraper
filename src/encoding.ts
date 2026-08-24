import { AxiosResponse } from "axios";

/**
 * El sitio decide el charset por endpoint: ISO-8859-1 en las páginas
 * renderizadas normalmente y UTF-8 en las respuestas AJAX (Ajax-Response).
 * Decodificamos según el header real en vez de asumir uno fijo.
 */
export function decodeBody(response: AxiosResponse<ArrayBuffer | Buffer>): string {
  const contentType: string = String(response.headers?.["content-type"] ?? "");
  const match = /charset=([^;]+)/i.exec(contentType);
  const charset = (match?.[1] ?? "iso-8859-1").toLowerCase().trim();
  const buffer = Buffer.from(response.data as any);

  if (charset.includes("utf-8") || charset.includes("utf8")) {
    return buffer.toString("utf-8");
  }
  return buffer.toString("latin1");
}
