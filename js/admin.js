const OWNER = "pracsegmentos";
const REPO = "catalogo-bienestar-nutresa";
const BRANCH = "main";
const DATA_PATH = "data/products.json";
const API = "https://api.github.com";

let token = localStorage.getItem("gh_token") || "";
let products = [];
let productsSha = null;
let currentCodigo = null;

function ghHeaders() {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToUtf8(b64) {
  const binary = atob(b64.replace(/\n/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

// Reintenta un par de veces ante fallas de red pasajeras (wifi inestable,
// etc.) antes de darse por vencido con "Failed to fetch".
async function fetchConReintento(url, options, attempts = 3) {
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fetch(url, options);
    } catch (err) {
      if (i === attempts) throw new Error("No se pudo conectar con GitHub. Revisa tu conexión a internet e intenta de nuevo.");
      await sleep(500 * i);
    }
  }
}

async function ghGetFile(path) {
  const res = await fetchConReintento(`${API}/repos/${OWNER}/${REPO}/contents/${path}?ref=${BRANCH}&_=${Date.now()}`, {
    headers: ghHeaders(),
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`No se pudo leer ${path} (${res.status})`);
  return res.json();
}

async function ghPutFile(path, base64Content, message, sha) {
  const body = { message, content: base64Content, branch: BRANCH };
  if (sha) body.sha = sha;
  const res = await fetchConReintento(`${API}/repos/${OWNER}/${REPO}/contents/${path}`, {
    method: "PUT",
    headers: { ...ghHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `Error guardando ${path} (${res.status})`);
  }
  return res.json();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function putFileWithRetry(path, base64Content, message, maxAttempts = 4) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const existing = await ghGetFile(path);
    try {
      return await ghPutFile(path, base64Content, message, existing ? existing.sha : null);
    } catch (err) {
      const isConflict = /does not match|sha/i.test(err.message);
      if (!isConflict || attempt === maxAttempts) throw err;
      await sleep(300 * attempt);
    }
  }
}

async function loadProducts() {
  const file = await ghGetFile(DATA_PATH);
  productsSha = file.sha;
  products = JSON.parse(base64ToUtf8(file.content));
  renderList();
}

async function fetchLatestProducts() {
  const file = await ghGetFile(DATA_PATH);
  return { list: JSON.parse(base64ToUtf8(file.content)), sha: file.sha };
}

// Siempre relee la última versión justo antes de guardar (en vez de reenviar
// la copia que se cargó al abrir la pestaña), para no pisar cambios hechos
// por otra persona, otra pestaña, o directo en GitHub mientras esta pestaña
// seguía abierta.
async function guardarConMerge(construirLista, message, maxAttempts = 4) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const { list, sha } = await fetchLatestProducts();
    const nuevaLista = construirLista(list);
    if (nuevaLista === null) return null; // el llamador canceló (ej: código duplicado)
    const content = utf8ToBase64(JSON.stringify(nuevaLista, null, 2));
    try {
      const result = await ghPutFile(DATA_PATH, content, message, sha);
      products = nuevaLista;
      productsSha = result.content.sha;
      return nuevaLista;
    } catch (err) {
      const isConflict = /does not match|sha/i.test(err.message);
      if (!isConflict || attempt === maxAttempts) throw err;
      await sleep(300 * attempt);
    }
  }
}

function renderList(filter = "") {
  const list = document.getElementById("admin-list");
  const f = filter.trim().toLowerCase();
  const filtered = products.filter(
    (p) => !f || p.nombre.toLowerCase().includes(f) || p.codigo.toLowerCase().includes(f)
  );
  list.innerHTML = filtered
    .map(
      (p) => `
      <div class="item ${p.codigo === currentCodigo ? "active" : ""}" data-codigo="${p.codigo}">
        <div>${p.nombre || "(sin nombre)"}</div>
        <div class="codigo">${p.codigo}</div>
      </div>`
    )
    .join("");
  list.querySelectorAll(".item").forEach((el) => {
    el.addEventListener("click", () => openProduct(el.dataset.codigo));
  });
}

function openProduct(codigo) {
  const p = products.find((x) => x.codigo === codigo);
  if (!p) return;
  currentCodigo = codigo;
  document.getElementById("form-title").textContent = `Editar: ${p.nombre}`;
  const form = document.getElementById("product-form");
  form.codigo.value = p.codigo;
  form.codigo.disabled = false;
  form.nombre.value = p.nombre || "";
  form.categoria.value = p.categoria || "";
  form.marca.value = p.marca || "";
  form.nota.value = p.nota || "";
  form.precio_empresa_cliente.value = p.precio_empresa_cliente ?? "";
  form.precio_sugerido_publico.value = p.precio_sugerido_publico ?? "";
  form.ingredientes.value = p.ingredientes || "";
  form.por_que_recomendarlo.value = p.por_que_recomendarlo || "";
  document.getElementById("preview-imagen").src = p.imagen || "images/placeholder.svg";
  document.getElementById("preview-imagen-nutricional").src =
    p.imagen_tabla_nutricional || "images/placeholder-nutricion.svg";
  document.getElementById("file-imagen").value = "";
  document.getElementById("file-imagen-nutricional").value = "";
  document.getElementById("btn-eliminar").hidden = false;
  document.getElementById("form-status").textContent = "";
  document.getElementById("admin-form-box").hidden = false;
  renderList(document.getElementById("admin-buscador").value);
}

function openNewProduct() {
  currentCodigo = null;
  document.getElementById("form-title").textContent = "Nuevo producto";
  const form = document.getElementById("product-form");
  form.reset();
  form.codigo.disabled = false;
  document.getElementById("preview-imagen").src = "images/placeholder.svg";
  document.getElementById("preview-imagen-nutricional").src = "images/placeholder-nutricion.svg";
  document.getElementById("btn-eliminar").hidden = true;
  document.getElementById("form-status").textContent = "";
  document.getElementById("admin-form-box").hidden = false;
  renderList(document.getElementById("admin-buscador").value);
}

async function compressImage(file, maxDim = 1600, quality = 0.85) {
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = reject;
    el.src = URL.createObjectURL(file);
  });
  let { width, height } = img;
  if (width > maxDim || height > maxDim) {
    const scale = maxDim / Math.max(width, height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  URL.revokeObjectURL(img.src);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

async function uploadBlob(blob, path, message) {
  const buffer = await blob.arrayBuffer();
  const base64 = arrayBufferToBase64(buffer);
  await putFileWithRetry(path, base64, message);
}

async function uploadImageIfNeeded(fileInputId, codigo, suffix, { withThumb = false } = {}) {
  const input = document.getElementById(fileInputId);
  const file = input.files[0];
  if (!file) return null;
  const path = `images/productos/${codigo}${suffix}.jpg`;
  const blob = await compressImage(file, 1600, 0.85);
  await uploadBlob(blob, path, `Actualizar foto de ${codigo}`);

  let thumbPath = null;
  if (withThumb) {
    thumbPath = `images/productos/${codigo}${suffix}-thumb.jpg`;
    const thumbBlob = await compressImage(file, 480, 0.75);
    await uploadBlob(thumbBlob, thumbPath, `Actualizar miniatura de ${codigo}`);
  }
  return { path, thumbPath };
}

let isSaving = false;

async function handleSave(e) {
  e.preventDefault();
  if (isSaving) return;
  const status = document.getElementById("form-status");
  const btn = document.getElementById("btn-guardar");
  const form = document.getElementById("product-form");
  const codigo = form.codigo.value.trim();

  if (!codigo || !form.nombre.value.trim()) {
    status.textContent = "Código y nombre son obligatorios.";
    return;
  }

  isSaving = true;
  btn.disabled = true;
  status.textContent = "Guardando...";
  try {
    const fotoProducto = await uploadImageIfNeeded("file-imagen", codigo, "", { withThumb: true });
    const fotoNutricional = await uploadImageIfNeeded("file-imagen-nutricional", codigo, "-nutricional");

    let duplicado = false;
    const message = `${currentCodigo ? "Actualizar" : "Agregar"} producto ${codigo}`;

    await guardarConMerge((list) => {
      const codigoEnUso = list.some((p) => p.codigo === codigo && p.codigo !== currentCodigo);
      if (codigoEnUso) {
        duplicado = true;
        return null;
      }
      const existing = currentCodigo ? list.find((p) => p.codigo === currentCodigo) : null;

      const updated = {
        codigo,
        nombre: form.nombre.value.trim(),
        categoria: form.categoria.value.trim(),
        ...(existing?.seccion ? { seccion: existing.seccion } : {}),
        marca: form.marca.value.trim(),
        nota: form.nota.value.trim(),
        imagen: fotoProducto?.path || existing?.imagen || "images/placeholder.svg",
        imagen_miniatura: fotoProducto?.thumbPath || existing?.imagen_miniatura || existing?.imagen || "images/placeholder.svg",
        imagen_tabla_nutricional:
          fotoNutricional?.path || existing?.imagen_tabla_nutricional || "images/placeholder-nutricion.svg",
        ingredientes: form.ingredientes.value.trim(),
        por_que_recomendarlo: form.por_que_recomendarlo.value.trim(),
        precio_empresa_cliente: form.precio_empresa_cliente.value === "" ? null : Number(form.precio_empresa_cliente.value),
        precio_sugerido_publico: form.precio_sugerido_publico.value === "" ? null : Number(form.precio_sugerido_publico.value),
      };

      const nuevaLista = [...list];
      const idx = currentCodigo ? nuevaLista.findIndex((p) => p.codigo === currentCodigo) : -1;
      if (idx >= 0) nuevaLista[idx] = updated;
      else nuevaLista.push(updated);
      return nuevaLista;
    }, message);

    if (duplicado) {
      status.textContent = "Ya existe otro producto con ese código.";
      return;
    }

    currentCodigo = codigo;
    status.textContent = "Guardado. El sitio se actualiza en 1-2 minutos.";
    renderList(document.getElementById("admin-buscador").value);
  } catch (err) {
    status.textContent = "Error: " + err.message;
  } finally {
    isSaving = false;
    btn.disabled = false;
  }
}

async function handleDelete() {
  if (!currentCodigo) return;
  if (!confirm(`¿Eliminar el producto ${currentCodigo}? Esta acción no se puede deshacer.`)) return;
  const status = document.getElementById("form-status");
  status.textContent = "Eliminando...";
  try {
    await guardarConMerge((list) => list.filter((p) => p.codigo !== currentCodigo), `Eliminar producto ${currentCodigo}`);
    document.getElementById("admin-form-box").hidden = true;
    currentCodigo = null;
    renderList(document.getElementById("admin-buscador").value);
  } catch (err) {
    status.textContent = "Error: " + err.message;
  }
}

function wirePreview(fileInputId, previewId) {
  document.getElementById(fileInputId).addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    document.getElementById(previewId).src = URL.createObjectURL(file);
  });
}

async function init() {
  if (token) {
    document.getElementById("login-box").hidden = true;
    document.getElementById("app-box").hidden = false;
    try {
      await loadProducts();
    } catch (err) {
      alert("No se pudo conectar con GitHub: " + err.message + "\nRevisa que el token sea válido.");
      localStorage.removeItem("gh_token");
      token = "";
      document.getElementById("login-box").hidden = false;
      document.getElementById("app-box").hidden = true;
    }
  }

  document.getElementById("btn-save-token").addEventListener("click", async () => {
    const val = document.getElementById("token-input").value.trim();
    if (!val) return;
    token = val;
    localStorage.setItem("gh_token", token);
    document.getElementById("login-box").hidden = true;
    document.getElementById("app-box").hidden = false;
    try {
      await loadProducts();
    } catch (err) {
      alert("No se pudo conectar: " + err.message);
      localStorage.removeItem("gh_token");
      token = "";
      document.getElementById("login-box").hidden = false;
      document.getElementById("app-box").hidden = true;
    }
  });

  document.getElementById("btn-logout").addEventListener("click", () => {
    localStorage.removeItem("gh_token");
    location.reload();
  });

  document.getElementById("btn-nuevo").addEventListener("click", openNewProduct);
  document.getElementById("btn-cancelar").addEventListener("click", () => {
    document.getElementById("admin-form-box").hidden = true;
    currentCodigo = null;
    renderList(document.getElementById("admin-buscador").value);
  });
  document.getElementById("btn-eliminar").addEventListener("click", handleDelete);
  document.getElementById("product-form").addEventListener("submit", handleSave);
  document.getElementById("admin-buscador").addEventListener("input", (e) => renderList(e.target.value));

  wirePreview("file-imagen", "preview-imagen");
  wirePreview("file-imagen-nutricional", "preview-imagen-nutricional");
}

init();
