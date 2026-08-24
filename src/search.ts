import { AxiosInstance } from "axios";
import { decodeBody } from "./encoding";
import { PaginacaoInfo, ProcessoResumo, SearchCriteria, SearchResult } from "./types";

const LIST_VIEW_PATH = "/pjeconsulta/ConsultaPublica/listView.seam";
const NO_SELECTION = "org.jboss.seam.ui.NoSelectionConverter.noSelectionValue";

const COMMON_HEADERS = {
  "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
  Referer: `https://pje.trf5.jus.br${LIST_VIEW_PATH}`,
  "X-Requested-With": "XMLHttpRequest",
};

export interface InitialPageState {
  viewState: string;
  captchaSrc: string;
}

/**
 * Carga la página de búsqueda desde cero: abre sesión (cookie JSESSIONID) y
 * devuelve el ViewState vigente junto con la URL de la imagen del captcha.
 */
export async function loadSearchPage(client: AxiosInstance): Promise<InitialPageState> {
  const response = await client.get(LIST_VIEW_PATH);
  const html = decodeBody(response);

  const viewStateMatch = /javax\.faces\.ViewState" id="javax\.faces\.ViewState" value="([^"]+)"/.exec(
    html
  );
  const captchaMatch = /captchaImg" src="([^"]+)"/.exec(html);

  if (!viewStateMatch || !captchaMatch) {
    throw new Error("No se pudo encontrar el ViewState o el captcha en la página de búsqueda");
  }

  return { viewState: viewStateMatch[1], captchaSrc: captchaMatch[1] };
}

function buildSearchBody(criteria: SearchCriteria, captchaText: string, viewState: string): URLSearchParams {
  const params = new URLSearchParams();
  params.set("AJAXREQUEST", "_viewRoot");
  params.set("consultaPublicaForm", "consultaPublicaForm");
  params.set(
    "consultaPublicaForm:Processo:jurisdicaoSecaoDecoration:jurisdicaoSecao",
    NO_SELECTION
  );
  params.set("consultaPublicaForm:Processo:ProcessoDecoration:Processo", criteria.numeroProcesso ?? "");
  params.set("consultaPublicaForm:Processo:j_id119:numeroProcessoPesqsuisaOriginario", "");
  params.set("consultaPublicaForm:nomeParte:nomeParteDecoration:nomeParte", criteria.nomeParte ?? "");
  params.set(
    "consultaPublicaForm:nomeParteAdvogado:nomeParteAdvogadoDecoration:nomeParteAdvogadoDecoration:nomeParteAdvogado",
    criteria.nomeParteAdvogado ?? ""
  );
  params.set("consultaPublicaForm:classeJudicial:idDecorateclasseJudicial:classeJudicial", "");
  params.set(
    "consultaPublicaForm:numeroCPFCNPJ:numeroCPFCNPJRadioCPFCNPJ:numeroCPFCNPJCNPJ",
    criteria.numeroCPFCNPJ ?? ""
  );
  params.set(
    "consultaPublicaForm:numeroOABParte:numeroOABParteDecoration:numeroOABParteEstadoCombo",
    NO_SELECTION
  );
  params.set("consultaPublicaForm:numeroOABParte:numeroOABParteDecoration:numeroOABParte", "");
  params.set("consultaPublicaForm:numeroOABParte:numeroOABParteDecoration:j_id258", "");
  params.set("consultaPublicaForm:captcha:j_id268:verifyCaptcha", captchaText);
  params.set("consultaPublicaForm:pesq", "consultaPublicaForm:pesq");
  params.set("autoScroll", "");
  params.set("consultaPublicaForm:j_idcl", "");
  params.set("consultaPublicaForm:_link_hidden_", "");
  params.set("javax.faces.ViewState", viewState);
  return params;
}

/**
 * Envía la búsqueda (equivalente al click en "Pesquisar"). El botón es un
 * <input type="button"> que sólo funciona vía AJAX (A4J.AJAX.Submit), así que
 * replicamos exactamente los parámetros que agrega ese script: AJAXREQUEST
 * apuntando a la raíz de la vista ("_viewRoot") y el par
 * consultaPublicaForm:pesq que identifica al botón pulsado.
 */
export async function submitSearch(
  client: AxiosInstance,
  criteria: SearchCriteria,
  captchaText: string,
  viewState: string
): Promise<SearchResult> {
  const body = buildSearchBody(criteria, captchaText, viewState);
  const response = await client.post(LIST_VIEW_PATH, body.toString(), { headers: COMMON_HEADERS });
  const html = decodeBody(response);

  if (/Resposta incorreta\./.test(html)) {
    throw new Error("Captcha incorrecto (\"Resposta incorreta\"), es necesario resolverlo de nuevo");
  }

  return parseResults(html);
}

/**
 * Solicita una página específica de resultados moviendo el slider de
 * paginación (rich:inputNumberSlider). No requiere reenviar el captcha: el
 * criterio de búsqueda queda almacenado en el backing bean de la sesión.
 */
export async function goToPage(
  client: AxiosInstance,
  paginacao: PaginacaoInfo,
  pageNumber: number,
  viewState: string
): Promise<SearchResult> {
  const params = new URLSearchParams();
  params.set("AJAXREQUEST", paginacao.containerId);
  params.set(paginacao.formId, paginacao.formId);
  params.set("autoScroll", "");
  params.set(`${paginacao.formId}:j_idcl`, "");
  params.set(`${paginacao.formId}:_link_hidden_`, "");
  params.set(paginacao.inputName, String(pageNumber));
  params.set(paginacao.ajaxParamName, paginacao.ajaxParamName);
  params.set("javax.faces.ViewState", viewState);

  const response = await client.post(LIST_VIEW_PATH, params.toString(), { headers: COMMON_HEADERS });
  const html = decodeBody(response);
  return parseResults(html);
}

function parsePaginacao(html: string): PaginacaoInfo | null {
  const sliderMatch =
    /Richfaces\.Slider\("([^"]+)",\{'minValue':'(\d+)','maxValue':'(\d+)','sliderValue':'(\d+)'/.exec(
      html
    );
  if (!sliderMatch) return null;

  const [, inputName, , maxValue, sliderValue] = sliderMatch;
  const tail = html.slice(sliderMatch.index, sliderMatch.index + 800);
  // Dentro del handler 'onchange' las comillas vienen escapadas (\' en vez de ')
  // porque está anidado en otro literal de cadena JS.
  const containerIdMatch = /\\?'containerId\\?':\\?'([^'\\]+)\\?'/.exec(tail);
  const paramMatch = /\\?'parameters\\?':\\?\{\\?'([^'\\]+)\\?':\\?'[^'\\]+\\?'\\?\}/.exec(tail);
  if (!containerIdMatch || !paramMatch) return null;

  const formId = inputName.split(":").slice(0, -1).join(":");

  return {
    formId,
    inputName,
    containerId: containerIdMatch[1],
    ajaxParamName: paramMatch[1],
    totalPaginas: Number(maxValue),
    paginaAtual: Number(sliderValue),
  };
}

function parseRow(rowHtml: string): ProcessoResumo | null {
  const detailMatch = /target="(\d+)popUpDetalhesProcessoConsultaPublica"/.exec(rowHtml);
  const signedMatch = /signedIdProcessoTrf=([a-f0-9]+)/.exec(rowHtml);
  const classeMatch = /divClasseJudicial"[^>]*><span style="font-weight: bold;">([^<]+)<\/span>/.exec(
    rowHtml
  );
  const numeroMatch = /divNumeroProcesso"[\s\S]*?<\/form>(\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4})/.exec(
    rowHtml
  );
  const orgaoMatch = /divOrgaoJulgador"[^>]*>([\s\S]*?)<\/div>/.exec(rowHtml);

  const partes: { tipo: string; nome: string }[] = [];
  const partesRegex = /<b>([^<]+)<\/b>\s*([^<]+)<\/span>/g;
  let partMatch: RegExpExecArray | null;
  const partesSection = /divPartesProcesso"[\s\S]*?<\/table>/.exec(rowHtml)?.[0] ?? "";
  while ((partMatch = partesRegex.exec(partesSection)) !== null) {
    partes.push({ tipo: partMatch[1].trim(), nome: partMatch[2].trim() });
  }

  const spanMatches = [...rowHtml.matchAll(/<span style="" title="">([^<]*)<\/span>/g)];

  if (!numeroMatch) return null;

  return {
    idProcessoTrf: detailMatch?.[1] ?? "",
    numeroProcesso: numeroMatch[1],
    classeJudicial: classeMatch?.[1]?.trim() ?? "",
    partes,
    orgaoJulgador: (orgaoMatch?.[1] ?? "").replace(/<br\s*\/?>/g, " ").replace(/\s+/g, " ").trim(),
    assunto: spanMatches[0]?.[1]?.trim() ?? "",
    ultimoEvento: spanMatches[1]?.[1]?.trim() ?? "",
    signedIdProcessoTrf: signedMatch?.[1] ?? null,
  };
}

export function parseResults(html: string): SearchResult {
  const totalMatch = /Foram encontrados:\s*([\d.,]+)\s*resultados/.exec(html);
  const totalResultados = totalMatch ? Number(totalMatch[1].replace(/[.,]/g, "")) : 0;

  const rowStarts = [...html.matchAll(/id="consultaPublicaList2:(\d+):divClasseJudicial"/g)].map(
    (m) => m.index
  );

  const processos: ProcessoResumo[] = [];
  for (let i = 0; i < rowStarts.length; i++) {
    const start = rowStarts[i];
    const end = i + 1 < rowStarts.length ? rowStarts[i + 1] : start + 6000;
    const rowHtml = html.slice(start, end);
    const parsed = parseRow(rowHtml);
    if (parsed) processos.push(parsed);
  }

  return { processos, totalResultados, paginacao: parsePaginacao(html) };
}
