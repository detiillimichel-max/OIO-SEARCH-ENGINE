const CATALOG_URL = "../data/catalog.json";
const DRIVE_GATEWAY_URL = "https://oio-drive-gateway.vercel.app/api/catalog";
const grid = document.getElementById("media-grid");
const searchInput = document.getElementById("search-input");
const statusEl = document.getElementById("catalog-status");
const countEl = document.getElementById("result-count");
const titleEl = document.getElementById("now-title");
const kindEl = document.getElementById("player-kind");
const frame = document.getElementById("player-frame");
const note = document.getElementById("player-note");
const nextButton = document.getElementById("next-btn");
let catalog = [];
let activeCategory = "todos";
let searchTerm = "";
let currentIndex = -1;
let currentDriveUrl = "";
let driveStarted = false;

function normalizeSearchText(value) {
  return String(value == null ? "" : value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function safeUrl(value) {
  try { const u = new URL(value); return ["https:", "http:"].includes(u.protocol) ? u.href : null; }
  catch { return null; }
}
async function fetchGatewayCatalog() {
  const response = await fetch(DRIVE_GATEWAY_URL, { cache: "no-store" });
  let payload = null;
  try { payload = await response.json(); } catch (_) {}
  if (!response.ok) {
    const detail = payload && payload.error ? " — " + payload.error : "";
    throw new Error("Gateway: HTTP " + response.status + detail);
  }
  if (!payload || payload.ok !== true || !Array.isArray(payload.videos)) throw new Error((payload && payload.error) || "Resposta do Gateway sem catálogo válido.");
  return { payload, cache: response.headers.get("X-Catalog-Cache") || "" };
}

function driveFileId(value) {
  try {
    const u = new URL(value);
    if (!["drive.google.com", "docs.google.com"].includes(u.hostname)) return null;
    return u.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/)?.[1] || u.searchParams.get("id");
  } catch { return null; }
}
function driveFolderId(value) {
  try {
    const u = new URL(value);
    if (u.hostname !== "drive.google.com") return null;
    return u.pathname.match(/\/(?:drive\/(?:mobile\/|u\/\d+\/)?folders|folders)\/([a-zA-Z0-9_-]+)/i)?.[1] || null;
  } catch { return null; }
}
function resourceKind(item, url) {
  const type = String(item.record_type || "").toLowerCase();
  if (type === "drive_folder" || driveFolderId(url)) return "drive_folder";
  if (type === "google_photos_share" || /(?:photos\.google\.com|photos\.app\.goo\.gl)/i.test(url)) return "google_photos_share";
  if (driveFileId(url)) return "drive_file";
  return "external";
}
function resourceKey(item, url) {
  const kind = resourceKind(item, url);
  const id = kind === "drive_file" ? driveFileId(url)
    : kind === "drive_folder" ? driveFolderId(url)
    : (item.source_id || item.id || "");
  if (id && kind !== "external") return kind + ":" + id;
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    return "external:" + parsed.href;
  } catch { return "external:" + String(url || "").trim(); }
}
function mergeProvenance(target, incoming) {
  const values = value => Array.isArray(value) ? value : (value ? [value] : []);
  target.sources = Array.from(new Set([...values(target.sources), target.source, ...values(incoming.sources), incoming.source].filter(Boolean).map(String)));
  target.origin_lots = Array.from(new Set([...values(target.origin_lots), target.origin_lot, ...values(incoming.origin_lots), incoming.origin_lot].filter(Boolean).map(String)));
  target.duplicate_count = Number(target.duplicate_count || 0) + Number(incoming.duplicate_count || 0) + 1;

  // Preserva todos os nomes encontrados para que a pesquisa não perca
  // um título quando o mesmo arquivo aparece em mais de um lote.
  const validTitles = [...values(target.search_titles), target.title, ...values(incoming.search_titles), incoming.title]
    .filter(value => value && !/^(?:conteúdo sem título|vídeo sem título|sem título)$/i.test(String(value).trim()))
    .map(value => String(value).trim());
  target.search_titles = Array.from(new Set(validTitles));

  const currentTitle = String(target.title || "").trim();
  const incomingTitle = String(incoming.title || "").trim();
  if ((!currentTitle || /^(?:conteúdo sem título|vídeo sem título|sem título)$/i.test(currentTitle)) && incomingTitle) {
    target.title = incomingTitle;
  }
}
function showDriveFallback(url, label = "Abrir no Google Drive") {
  const link = document.createElement("a");
  link.className = "drive-fallback";
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = label;
  return link;
}
function startDrivePlayback(id, title) {
  const iframe = frame.querySelector("iframe");
  if (!iframe || !id) return;
  driveStarted = true;
  // Aciona tela cheia diretamente no gesto do usuário, antes de navegar o iframe.
  const fullscreenTarget = frame;
  let fullscreenRequest = null;
  if (fullscreenTarget.requestFullscreen) {
    try { fullscreenRequest = fullscreenTarget.requestFullscreen(); } catch (_) {}
  }
  iframe.src = "https://drive.google.com/file/d/" + encodeURIComponent(id) + "/preview?autoplay=1";
  const action = frame.querySelector(".preview-action");
  if (action) action.remove();
  if (fullscreenRequest && typeof fullscreenRequest.catch === "function") fullscreenRequest.catch(() => {});
  note.textContent = "Reprodução solicitada. Se o navegador não permitir tela cheia automática, use o botão Tela cheia. Para qualquer falha, abra no Google Drive.";
}
function playItem(index) {
  const item = catalog[index];
  if (!item) return;
  const url = safeUrl(item.url);
  if (!url) { note.textContent = "Este item não possui uma URL HTTP/HTTPS válida."; return; }
  currentIndex = index;
  currentDriveUrl = url;
  driveStarted = false;
  titleEl.textContent = item.title || "Conteúdo selecionado";
  kindEl.textContent = (item.category || "FILMES").toUpperCase();
  nextButton.disabled = index >= catalog.length - 1;
  frame.replaceChildren();
  const kind = resourceKind(item, url);
  const id = driveFileId(url);
  if (kind === "drive_folder" || kind === "google_photos_share" || kind === "external") {
    const link = showDriveFallback(url,
      kind === "drive_folder" ? "Abrir coleção no Google Drive" :
      kind === "google_photos_share" ? "Abrir coleção no Google Fotos" : "Abrir fonte externa");
    link.classList.add("player-source-action");
    frame.appendChild(link);
    note.textContent = kind === "drive_folder"
      ? "Coleção preservada como card. Abra a pasta para acessar os vídeos; os arquivos internos ainda precisam ser enumerados individualmente."
      : kind === "google_photos_share"
        ? "Coleção do Google Fotos preservada como card e aberta na fonte original."
        : "Link externo preservado como card e aberto na fonte original.";
  } else if (id) {
    const iframe = document.createElement("iframe");
    iframe.src = "https://drive.google.com/file/d/" + encodeURIComponent(id) + "/preview";
    iframe.title = item.title || "Pré-visualização Google Drive";
    iframe.allow = "autoplay; fullscreen; picture-in-picture";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "no-referrer";
    frame.appendChild(iframe);

    const overlay = document.createElement("div");
    overlay.className = "preview-action";
    const play = document.createElement("button");
    play.type = "button";
    play.className = "preview-play";
    play.innerHTML = '<span aria-hidden="true">▶</span><b>Reproduzir</b>';
    play.addEventListener("click", () => startDrivePlayback(id, item.title));
    overlay.appendChild(play);
    frame.appendChild(overlay);
    frame.appendChild(showDriveFallback(url));
    note.textContent = "Prévia oficial do Drive. Toque em Reproduzir para solicitar o início; a autorização e a compatibilidade são controladas pelo Drive.";
  } else if (item.playback_type === "direct" && item.authorized === true) {
    const video = document.createElement("video");
    video.controls = true; video.playsInline = true; video.preload = "metadata";
    video.src = url;
    const poster = safeUrl(item.poster); if (poster) video.poster = poster;
    frame.appendChild(video);
    frame.appendChild(showDriveFallback(url, "Abrir fonte"));
    note.textContent = "Reprodução direta de uma fonte identificada como autorizada.";
  } else {
    const link = showDriveFallback(url, "Abrir fonte em nova aba");
    frame.appendChild(link);
    note.textContent = "Esta fonte não foi configurada para reprodução direta autorizada.";
  }
  document.querySelector(".player-section").scrollIntoView({behavior:"smooth",block:"start"});
}
function playNextEpisode() {
  if (currentIndex < 0 || currentIndex >= catalog.length - 1) return;
  playItem(currentIndex + 1);
}
function render() {
  const filtered = catalog.map((item,index)=>({item,index})).filter(({item})=>{
    // Uma pesquisa digitada sempre consulta a biblioteca unificada inteira,
    // mesmo que uma aba de categoria estivesse selecionada anteriormente.
    const categoryOk = Boolean(searchTerm) || activeCategory === "todos" || item.category === activeCategory;
    const text = normalizeSearchText([item.title,...(item.search_titles||[]),item.name,item.filename,item.fileName,item.folder_title,item.description,item.category,item.kind,item.source,item.origin_lot,item.season,item.episode,...(item.tags||[])].join(" "));
    const terms = searchTerm.split(" ").filter(Boolean);
    return categoryOk && terms.every(term => text.includes(term));
  });
  countEl.textContent = filtered.length + (filtered.length === 1 ? " título" : " títulos");
  grid.replaceChildren();
  if (!filtered.length) {
    const empty=document.createElement("div"); empty.className="empty-library";
    empty.textContent=catalog.length?"Nenhum resultado para este filtro.":"O catálogo carregou, mas não contém itens.";
    grid.appendChild(empty); return;
  }
  let row = null;
  for (let cardIndex = 0; cardIndex < filtered.length; cardIndex += 1) {
    const {item,index} = filtered[cardIndex];
    if (cardIndex % 10 === 0) {
      row = document.createElement("section");
      row.className = "media-row";
      row.setAttribute("aria-label", "Fileira " + (Math.floor(cardIndex / 10) + 1));
      const rowCounter = document.createElement("div");
      rowCounter.className = "media-row-counter";
      const first = cardIndex + 1;
      const last = Math.min(cardIndex + 10, filtered.length);
      rowCounter.textContent = first + "–" + last + " de " + filtered.length;
      row.appendChild(rowCounter);
      grid.appendChild(row);
    }
    const card=document.createElement("article"); card.className="media-card"; card.tabIndex=0; card.setAttribute("role","button"); card.setAttribute("aria-label","Reproduzir "+(item.title||"conteúdo"));
    const poster=document.createElement("div"); poster.className="poster-placeholder";
    const kind=resourceKind(item,item.url);
    const fileId=driveFileId(item.url);
    if(fileId){
      const image=document.createElement("img");
      image.className="poster-image";
      image.alt="";
      image.loading="lazy";
      image.src="https://drive.google.com/thumbnail?id="+encodeURIComponent(fileId)+"&sz=w640";
      image.addEventListener("error",()=>{image.remove();poster.classList.add("poster-fallback");},{once:true});
      poster.appendChild(image);
    } else poster.classList.add("poster-fallback");
    const shade=document.createElement("span"); shade.className="poster-shade";
    const playMark=document.createElement("span"); playMark.className="poster-play"; playMark.textContent="▶";
    const tag=document.createElement("span"); tag.className="poster-tag"; tag.textContent=(item.category||"FILMES").toUpperCase();
    poster.append(shade,playMark,tag); card.appendChild(poster);
    const info=document.createElement("div"); info.className="media-info";
    const h=document.createElement("h3"); h.textContent=item.title||"Sem título";
    const p=document.createElement("p");
    p.textContent = kind === "drive_folder" ? "▣  Abrir coleção"
      : kind === "google_photos_share" ? "↗  Abrir Google Fotos"
      : kind === "external" ? "↗  Abrir fonte externa" : "▶  Assistir agora";
    const sourceTag=document.createElement("small");
    sourceTag.className="media-source-kind";
    sourceTag.textContent = kind === "drive_folder" ? "COLEÇÃO"
      : kind === "google_photos_share" ? "GOOGLE FOTOS"
      : kind === "external" ? "LINK EXTERNO" : "ARQUIVO";
    info.append(h,p,sourceTag); card.appendChild(info);
    card.addEventListener("click",()=>playItem(index));
    card.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();playItem(index);}});
    row.appendChild(card);
  }
}
function classifyGatewayVideo(video) {
  const explicit = normalizeSearchText(video.category || "");
  const folder = normalizeSearchText(video.folderPath || video.folder_path || video.path || "");
  const title = normalizeSearchText(video.name || video.title || video.filename || "");
  const text = folder + " " + title;

  const has = pattern => pattern.test(text);
  if (["filmes", "filme", "movies", "movie"].includes(explicit)) {
    return { category: "filmes", reason: "Categoria informada pela fonte" };
  }
  if (["series", "serie", "tv"].includes(explicit)) {
    return { category: "series", reason: "Categoria informada pela fonte" };
  }
  if (["desenhos", "desenho", "animacao", "anime", "cartoon"].includes(explicit)) {
    return { category: "desenhos", reason: "Categoria informada pela fonte" };
  }
  if (["documentarios", "documentario", "documentary"].includes(explicit)) {
    return { category: "documentarios", reason: "Categoria informada pela fonte" };
  }

  // Primeiro usa sinais fortes na pasta de origem; depois, padrões no título.
  if (/(^| )(series|serie|seriados|temporadas|temporada|tv shows)( |$)/.test(folder) ||
      /(?:s\d{1,2}\s*e\d{1,2}|\b\d{1,2}x\d{1,2}\b|episodio\s*\d+|temporada\s*\d+)/.test(title)) {
    return { category: "series", reason: "Pasta, temporada ou episódio identificado pelo nome" };
  }
  if (/(^| )(documentarios|documentario|documentary|docs)( |$)/.test(folder) ||
      /\b(documentario|documentary|documentarios)\b/.test(title)) {
    return { category: "documentarios", reason: "Pasta ou título indica documentário" };
  }
  if (/(^| )(desenhos|desenho|animacoes|animacao|animes|anime|cartoons|cartoon|kids|infantil)( |$)/.test(folder) ||
      /\b(anime|cartoon|animacao|desenho animado|desenhos animados)\b/.test(title)) {
    return { category: "desenhos", reason: "Pasta ou título indica animação" };
  }
  if (/(^| )(filmes|filme|movies|movie|cinema|longas)( |$)/.test(folder)) {
    return { category: "filmes", reason: "Pasta de origem indica filmes" };
  }

  // Não adivinha a categoria quando nome e pasta não fornecem evidência.
  return { category: "videos", reason: "Aguardando classificação por pasta ou metadados" };
}

async function loadCatalog() {
  statusEl.textContent = "Carregando catálogo local e Gateway…";
  try {
    // As duas fontes são lidas separadamente. O catálogo local nunca é substituído.
    const [localResult, gatewayResult, driveBuscasResult, discoveryResult] = await Promise.allSettled([
      fetch(CATALOG_URL + "?v=" + Date.now(), { cache: "no-store" }).then(async response => {
        if (!response.ok) throw new Error("Catálogo local: HTTP " + response.status);
        return response.json();
      }),
      fetchGatewayCatalog(),
      Promise.resolve().then(() => {
        if (!window.OIODriveBuscas || typeof window.OIODriveBuscas.load !== "function") {
          throw new Error("Adaptador Drive-buscas não carregado.");
        }
        return window.OIODriveBuscas.load();
      }),
      fetch("../data/discovery-library.json?v=" + Date.now(), {cache:"no-store"}).then(async response => {
        if (!response.ok) throw new Error("Biblioteca de desenhos: HTTP " + response.status);
        return response.json();
      })
    ]);

    let localItems = [];
    let gatewayItems = [];
    let driveBuscasItems = [];
    let driveBuscasMeta = {};
    let drawingItems = [];
    let localError = null;
    let gatewayError = null;
    let driveBuscasError = null;
    let gatewayCache = "";

    if (localResult.status === "fulfilled") {
      const payload = localResult.value;
      localItems = Array.isArray(payload) ? payload : (Array.isArray(payload.items) ? payload.items : []);
    } else {
      localError = localResult.reason;
      console.warn("OIO Media: catálogo local indisponível.", localError);
    }

    if (gatewayResult.status === "fulfilled") {
      const payload = gatewayResult.value.payload;
      gatewayCache = gatewayResult.value.cache;
      if (payload && payload.ok === true && Array.isArray(payload.videos)) {
        // O Gateway só inclui itens cujo acesso anônimo foi confirmado.
        gatewayItems = payload.videos.map(video => ({
          id: video.id,
          title: video.title || video.name || video.fileName || video.filename || "Vídeo sem título",
          filename: video.name || video.fileName || video.filename || "",
          mimeType: video.mimeType || "",
          url: video.url || video.webViewLink || video.previewUrl || "",
          poster: video.thumbnailUrl || "",
          category: classifyGatewayVideo(video).category,
          classification_reason: classifyGatewayVideo(video).reason,
          description: "Arquivo listado no Google Drive pelo OIO-DRIVE-GATEWAY. Acesso público e reprodução ainda não verificados.",
          source: "OIO-DRIVE-GATEWAY",
          access: video.access || "ACCESS_UNKNOWN",
          playback_type: "drive_preview"
        }));
      } else {
        gatewayError = new Error("Resposta do Gateway sem catálogo válido.");
      }
    } else {
      gatewayError = gatewayResult.reason;
      console.warn("OIO Media: Gateway indisponível; mantendo catálogo local.", gatewayError);
    }

    if (discoveryResult.status === "fulfilled" && Array.isArray(discoveryResult.value.items)) {
      drawingItems = discoveryResult.value.items.flatMap(folder =>
        (folder.files || []).map(file => ({
          ...file, title: file.name || "Arquivo sem título", category: file.category || "videos",
          source: "OIO-DISCOVERY-LIBRARY", record_type: "drive_file", playback_type: "drive_preview",
          authorized: false, discovery_candidate: true, folder_title: folder.title || "",
          description: file.classification_reason || "Classificação por nome e pasta; acesso individual ainda não verificado."
        }))
      );
    } else { console.warn("OIO Media: biblioteca classificada indisponível.", discoveryResult.reason); }
    if (driveBuscasResult.status === "fulfilled" && driveBuscasResult.value && Array.isArray(driveBuscasResult.value.items)) {
      driveBuscasItems = driveBuscasResult.value.items;
      driveBuscasMeta = driveBuscasResult.value.meta || {};
    } else {
      driveBuscasError = driveBuscasResult.status === "rejected"
        ? driveBuscasResult.reason
        : new Error("Adaptador Drive-buscas sem catálogo válido.");
      console.warn("OIO Media: importação Drive-buscas indisponível; mantendo as fontes existentes.", driveBuscasError);
    }

    if (localError && gatewayError) {
      throw new Error("Não foi possível carregar nenhuma fonte. " +
        String(localError.message || localError) + " / " +
        String(gatewayError.message || gatewayError));
    }

    // Unifica todas as fontes sem descartar a procedência dos registros repetidos.
    const merged = [];
    const seen = new Map();
    const incomingItems = [...localItems, ...gatewayItems, ...driveBuscasItems, ...drawingItems];
    let invalidUrlCount = 0;
    for (const item of incomingItems) {
      const url = item.url || item.previewUrl || item.embed_url || "";
      if (!safeUrl(url)) { invalidUrlCount += 1; continue; }
      const key = resourceKey(item, url);
      if (seen.has(key)) {
        mergeProvenance(merged[seen.get(key)], item);
        continue;
      }
      const kind = resourceKind(item, url);
      const normalized = {
        ...item,
        id: item.id || driveFileId(url) || driveFolderId(url) || key,
        title: item.title || item.name || item.filename || ("Conteúdo " + (merged.length + 1)),
        category: ["desenhos_animacoes", "desenhos"].includes(String(item.category || "").toLowerCase()) ? "desenhos" : (item.category === "filmes_series" ? "filmes" : (item.category || "filmes")),
        record_type: kind,
        playback_type: kind === "drive_file" ? "drive_preview" : (kind === "drive_folder" || kind === "google_photos_share" ? "external" : (item.playback_type || "external")),
        url,
        sources: Array.from(new Set([...(Array.isArray(item.sources) ? item.sources : []), item.source].filter(Boolean).map(String))),
        origin_lots: Array.from(new Set([...(Array.isArray(item.origin_lots) ? item.origin_lots : []), item.origin_lot].filter(Boolean).map(String))),
        duplicate_count: Number(item.duplicate_count || 0)
      };
      seen.set(key, merged.length);
      merged.push(normalized);
    }

    catalog = merged;
    const cardTypes = catalog.reduce((counts, item) => {
      const kind = resourceKind(item, item.url);
      counts[kind] = (counts[kind] || 0) + 1;
      return counts;
    }, {});
    const gatewayCount = gatewayItems.filter(item => safeUrl(item.url)).length;
    const localCount = localItems.filter(item => safeUrl(item.url)).length;
    const sourceLabel = gatewayError
      ? "Catálogo local • Gateway indisponível"
      : "Biblioteca integrada";
    const refreshLabel = gatewayCache === "REFRESHED" ? " • Drive atualizado agora"
      : gatewayCache === "COOLDOWN" ? " • atualização recente; cache preservado"
      : gatewayCache === "STALE" ? " • última cópia válida preservada"
      : gatewayCache === "HIT" ? " • cache do Gateway" : "";
    const driveBuscasCount = driveBuscasItems.filter(item => safeUrl(item.url)).length;
    const driveBuscasRawCount = Number(driveBuscasMeta.raw_records || driveBuscasCount);
    const driveBuscasDuplicateCount = Number(driveBuscasMeta.duplicate_records || 0);
    const importLabel = driveBuscasError
      ? " • Drive-buscas indisponível"
      : " • Drive-buscas: " + driveBuscasCount + " registros únicos de " + driveBuscasRawCount +
        " referências (" + driveBuscasDuplicateCount + " duplicadas)";
    statusEl.textContent = sourceLabel + " • " + catalog.length + " cards únicos" +
      " (" + localCount + " catálogo + " + gatewayCount + " Gateway antes de deduplicar)" +
      " • arquivos: " + (cardTypes.drive_file || 0) +
      " • pastas: " + (cardTypes.drive_folder || 0) +
      " • externos: " + ((cardTypes.external || 0) + (cardTypes.google_photos_share || 0)) +
      " • URLs inválidas: " + invalidUrlCount + importLabel + refreshLabel;
    render();
  } catch (error) {
    statusEl.textContent = "Falha ao carregar catálogo";
    grid.replaceChildren();
    const message = document.createElement("div");
    message.className = "empty-library";
    message.textContent = "Não foi possível carregar o catálogo. " + String(error.message || error);
    grid.appendChild(message);
    console.error("OIO Media catalog:", error);
  } finally {
  }
}
searchInput.addEventListener("input",()=>{searchTerm=normalizeSearchText(searchInput.value);render();});
document.querySelectorAll(".filter").forEach(button=>button.addEventListener("click",()=>{
  document.querySelectorAll(".filter").forEach(b=>b.classList.remove("active"));
  button.classList.add("active"); activeCategory=button.dataset.category; render();
}));
nextButton.addEventListener("click",playNextEpisode);

// Navegação Lucide: atalhos para todas as áreas existentes do aplicativo.
function setActiveBottom(link) {
  document.querySelectorAll(".bottom-link").forEach(item => item.classList.toggle("active", item === link));
}
document.querySelectorAll("[data-bottom-category]").forEach(button => {
  button.addEventListener("click", () => {
    const category = button.dataset.bottomCategory;
    activeCategory = category;
    searchTerm = "";
    searchInput.value = "";
    document.querySelectorAll(".filter").forEach(tab => tab.classList.toggle("active", tab.dataset.category === category));
    setActiveBottom(button);
    render();
    document.getElementById("biblioteca").scrollIntoView({behavior:"smooth",block:"start"});
  });
});
document.querySelectorAll("[data-bottom-target]").forEach(link => {
  link.addEventListener("click", event => {
    event.preventDefault();
    const target = link.dataset.bottomTarget;
    setActiveBottom(link);
    if (target === "inicio") {
      activeCategory = "todos"; searchTerm = ""; searchInput.value = "";
      document.querySelectorAll(".filter").forEach(tab => tab.classList.toggle("active", tab.dataset.category === "todos"));
      render();
    }
    const defined = target === "workspace-defined";
    document.getElementById("workspace-existing").hidden = defined;
    document.getElementById("workspace-existing").classList.toggle("active", !defined);
    document.getElementById("workspace-defined").hidden = !defined;
    document.getElementById("workspace-defined").classList.toggle("active", defined);
    document.getElementById(target)?.scrollIntoView({behavior:"smooth",block:"start"});
  });
});
document.getElementById("fullscreen-btn").addEventListener("click",()=>{
  const target=frame.querySelector("iframe,video")||frame;
  if(target.requestFullscreen) target.requestFullscreen().catch(()=>{});
  else if(frame.requestFullscreen) frame.requestFullscreen().catch(()=>{});
});
loadCatalog();
window.addEventListener("load", () => { if (window.lucide?.createIcons) window.lucide.createIcons(); });


// Abas de status: o conteúdo existente permanece isolado e inalterado.
document.querySelectorAll("[data-workspace]").forEach(button => {
  button.addEventListener("click", () => {
    const target = button.dataset.workspace;
    document.querySelectorAll("[data-workspace]").forEach(tab => tab.classList.toggle("active", tab === button));
    document.querySelectorAll(".workspace-panel").forEach(panel => {
      const active = panel.id === (target === "existing" ? "workspace-existing" : "workspace-defined");
      panel.hidden = !active;
      panel.classList.toggle("active", active);
    });
  });
});



