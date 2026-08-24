import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";
import { AxiosInstance } from "axios";
import { log } from "./log";

/**
 * Punto de extensión para resolver el captcha del formulario de búsqueda.
 * Recibe la ruta del archivo de imagen ya guardado en disco y debe devolver
 * el texto del captcha. La implementación por defecto (`manualCaptchaSolver`)
 * pausa la ejecución y lo pide por consola; se puede sustituir por un
 * resolvedor automático (servicio propio, modelo OCR, etc.) sin tocar el
 * resto del scraper.
 */
export type CaptchaSolver = (imagePath: string) => Promise<string>;

export const manualCaptchaSolver: CaptchaSolver = async (imagePath: string) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise<string>((resolve) => {
    rl.question(
      `\nCAPTCHA requerido. Abre la imagen y escribe el texto que ves:\n  ${imagePath}\n> `,
      (value) => resolve(value.trim())
    );
  });
  rl.close();
  return answer;
};

/**
 * Descarga la imagen del captcha actual (usa la cookie de sesión ya presente
 * en el jar del cliente) y la guarda en `outDir`.
 */
export async function downloadCaptchaImage(
  client: AxiosInstance,
  captchaSrc: string,
  outDir: string
): Promise<string> {
  fs.mkdirSync(outDir, { recursive: true });
  const response = await client.get(captchaSrc, {
    headers: { Referer: "https://pje.trf5.jus.br/pjeconsulta/ConsultaPublica/listView.seam" },
  });
  const imagePath = path.join(outDir, `captcha-${Date.now()}.jpg`);
  fs.writeFileSync(imagePath, Buffer.from(response.data));
  log.info(`Captcha guardado en ${imagePath}`);
  return imagePath;
}

export async function solveCaptcha(
  client: AxiosInstance,
  captchaSrc: string,
  outDir: string,
  solver: CaptchaSolver = manualCaptchaSolver
): Promise<string> {
  const imagePath = await downloadCaptchaImage(client, captchaSrc, outDir);
  const text = await solver(imagePath);
  if (!text) {
    throw new Error("No se recibió texto para el captcha");
  }
  return text;
}
