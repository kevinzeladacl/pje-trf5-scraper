import axios, { AxiosInstance, AxiosResponse } from "axios";
import { CookieJar } from "tough-cookie";
import { wrapper } from "axios-cookiejar-support";
import { log, sleep } from "./log";

const BASE_URL = "https://pje.trf5.jus.br";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

/**
 * Crea un cliente HTTP con soporte de cookies (jsessionid + cookies de
 * balanceo) para mantener una única sesión a lo largo de todo el scraping.
 */
export function createHttpClient(): AxiosInstance {
  const jar = new CookieJar();
  const client = wrapper(
    axios.create({
      baseURL: BASE_URL,
      jar,
      withCredentials: true,
      headers: {
        "User-Agent": USER_AGENT,
        "Accept-Language": "pt-BR,pt;q=0.9,es;q=0.8,en;q=0.7",
      },
      // El sitio responde binarios (PDF/JPEG) y HTML/XML; dejamos que axios
      // entregue buffers crudos para poder decidir cómo decodificar cada caso.
      responseType: "arraybuffer",
      validateStatus: () => true,
      maxRedirects: 5,
      timeout: 30000,
    })
  );
  return client;
}

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

/**
 * Ejecuta una petición HTTP reintentando con backoff exponencial ante
 * respuestas 429 (Too Many Requests). Si tras agotar los reintentos sigue
 * fallando, relanza el último error para que el llamador lo registre como
 * fallido y continúe con el siguiente documento.
 */
export async function requestWithBackoff(
  fn: () => Promise<AxiosResponse>,
  context: string,
  opts: RetryOptions = {}
): Promise<AxiosResponse> {
  const maxRetries = opts.maxRetries ?? 5;
  const baseDelayMs = opts.baseDelayMs ?? 1000;
  const maxDelayMs = opts.maxDelayMs ?? 30000;

  let attempt = 0;
  while (true) {
    const response = await fn();

    if (response.status !== 429) {
      return response;
    }

    attempt++;
    if (attempt > maxRetries) {
      throw new Error(
        `${context}: se agotaron los ${maxRetries} reintentos tras recibir 429 repetidamente`
      );
    }

    const retryAfterHeader = response.headers?.["retry-after"];
    const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : undefined;
    const backoff = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
    const jitter = Math.random() * 250;
    const delayMs = retryAfterMs && !Number.isNaN(retryAfterMs) ? retryAfterMs : backoff + jitter;

    log.warn(
      `${context}: 429 Too Many Requests (intento ${attempt}/${maxRetries}). Reintentando en ${Math.round(
        delayMs
      )}ms`
    );
    await sleep(delayMs);
  }
}
