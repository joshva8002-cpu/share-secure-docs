const state = {
  mode: "write",
  importedFile: null,
  activeDocumentId: new URLSearchParams(window.location.search).get("doc"),
  approvedEmail: "",
  activeDocumentMeta: null
};

const ownerForm = document.getElementById("owner-form");
const ownerResult = document.getElementById("owner-result");
const writeMode = document.getElementById("write-mode");
const importMode = document.getElementById("import-mode");
const passwordWrap = document.getElementById("password-wrap");
const fileInput = document.getElementById("file-input");
const visitorEmpty = document.getElementById("visitor-empty");
const visitorCard = document.getElementById("visitor-card");
const requestList = document.getElementById("request-list");

init();

function init() {
  bindModeButtons();
  bindPasswordToggle();
  bindFileImport();
  ownerForm.addEventListener("submit", handleOwnerSubmit);
  refreshRequestList();
  if (state.activeDocumentId) {
    loadSharedDocument(state.activeDocumentId);
  }
}

function bindModeButtons() {
  document.querySelectorAll(".mode-btn").forEach((button) => {
    button.addEventListener("click", () => {
      state.mode = button.dataset.mode;
      document.querySelectorAll(".mode-btn").forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
      writeMode.classList.toggle("hidden", state.mode !== "write");
      importMode.classList.toggle("hidden", state.mode !== "import");
    });
  });
}

function bindPasswordToggle() {
  document.querySelectorAll('input[name="downloadMode"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      const needsPassword = document.querySelector('input[name="downloadMode"]:checked').value === "with-password";
      passwordWrap.classList.toggle("hidden", !needsPassword);
      if (!needsPassword) {
        document.getElementById("password").value = "";
      }
    });
  });
}

function bindFileImport() {
  fileInput.addEventListener("change", async (event) => {
    const [file] = event.target.files;
    state.importedFile = file || null;
  });
}

async function handleOwnerSubmit(event) {
  event.preventDefault();

  const title = document.getElementById("title").value.trim();
  const description = document.getElementById("description").value.trim();
  const accessType = document.querySelector('input[name="accessType"]:checked').value;
  const downloadMode = document.querySelector('input[name="downloadMode"]:checked').value;
  const password = document.getElementById("password").value;

  let filePayload;
  if (state.mode === "import") {
    if (!state.importedFile) {
      showOwnerMessage("Please choose a file to import.", true);
      return;
    }
    filePayload = await fileToPayload(state.importedFile);
  } else {
    const content = document.getElementById("content").value;
    if (!content.trim()) {
      showOwnerMessage("Please enter document content before generating the link.", true);
      return;
    }
    filePayload = {
      fileName: `${(title || "document").replace(/\s+/g, "-").toLowerCase()}.txt`,
      mimeType: "text/plain",
      fileContent: utf8ToBase64(content)
    };
  }

  if (downloadMode === "with-password" && !password.trim()) {
    showOwnerMessage("Download password is required when password protection is enabled.", true);
    return;
  }

  const response = await fetch("/api/documents", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title,
      description,
      accessType,
      downloadMode,
      password,
      ...filePayload
    })
  });

  const data = await response.json();
  if (!response.ok) {
    showOwnerMessage(data.error || "Unable to create the document link.", true);
    return;
  }

  const shareLink = data.shareLink;
  const passwordNote =
    data.document.downloadMode === "with-password"
      ? `<div class="password-note"><strong>Download passkey</strong><code>${escapeHtml(password)}</code></div>`
      : "";
  ownerResult.classList.remove("hidden");
  ownerResult.innerHTML = `
    <strong>Share link ready</strong>
    <p>Your document is saved. Share this link with visitors.</p>
    <div class="badge-row">
      <span class="badge">${data.document.accessType === "restricted" ? "Restricted access" : "Anyone can open"}</span>
      <span class="badge warn">${data.document.downloadMode === "with-password" ? "Password needed for download" : "Download without password"}</span>
    </div>
    <div class="link-box">
      <input type="text" value="${shareLink}" readonly />
      <button class="secondary-btn" type="button" id="copy-link-btn">Copy Link</button>
    </div>
    ${passwordNote}
    ${data.document.downloadMode === "with-password" ? `<p class="meta">Share the passkey separately only with people who should be allowed to download.</p>` : ""}
  `;

  document.getElementById("copy-link-btn").addEventListener("click", async () => {
    await navigator.clipboard.writeText(shareLink);
    showOwnerMessage("Share link copied to clipboard.");
  });

  ownerForm.reset();
  state.importedFile = null;
  passwordWrap.classList.add("hidden");
  refreshRequestList();
}

async function loadSharedDocument(id) {
  const response = await fetch(`/api/documents/${id}`);
  const data = await response.json();
  if (!response.ok) {
    visitorEmpty.textContent = data.error || "Unable to load this shared document.";
    return;
  }

  visitorEmpty.classList.add("hidden");
  visitorCard.classList.remove("hidden");
  state.activeDocumentMeta = data;
  state.approvedEmail = "";

  const basePreview = `
    <div class="doc-preview">
      <strong>${escapeHtml(data.title)}</strong>
      <p>${escapeHtml(data.description || "No description provided.")}</p>
      <div class="badge-row">
        <span class="badge">${data.accessType === "restricted" ? "Restricted access" : "Open link access"}</span>
        <span class="badge warn">${data.downloadMode === "with-password" ? "Password download" : "Direct download"}</span>
      </div>
    </div>
  `;

  if (data.accessType === "restricted") {
    visitorCard.innerHTML = `
      ${basePreview}
      <div class="stack">
        <p class="meta">This document is restricted. Visitors need owner approval before opening the file.</p>
        <label>
          Enter your email
          <input type="email" id="request-email" placeholder="visitor@example.com" />
        </label>
        <div class="action-row">
          <button class="secondary-btn" type="button" id="request-btn">Request Access</button>
          <button class="ghost-btn" type="button" id="check-btn">Check Approval</button>
        </div>
        <div id="restricted-zone" class="stack"></div>
        <p id="visitor-message" class="meta"></p>
      </div>
    `;

    const tryUnlock = async () => {
      const email = document.getElementById("request-email").value.trim();
      if (!email) {
        showVisitorMessage("Enter your email to continue.", true);
        return;
      }

      const statusResponse = await fetch(
        `/api/access-status?documentId=${encodeURIComponent(id)}&email=${encodeURIComponent(email)}`
      );
      const statusData = await statusResponse.json();

      if (statusData.status === "approved") {
        state.approvedEmail = email;
        showVisitorMessage("Access approved. You can download the document now.");
        await renderProtectedExperience(id, data, email);
      } else if (statusData.status === "pending") {
        showVisitorMessage("Your request is still pending owner approval.", true);
      } else if (statusData.status === "rejected") {
        showVisitorMessage("Owner rejected this access request.", true);
      } else {
        showVisitorMessage("No access request found for this email yet.", true);
      }
    };

    document.getElementById("request-btn").addEventListener("click", async () => {
      const email = document.getElementById("request-email").value.trim();
      if (!email) {
        showVisitorMessage("Please enter your email before sending the request.", true);
        return;
      }

      const reqResponse = await fetch("/api/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentId: id, email })
      });

      const reqData = await reqResponse.json();
      if (!reqResponse.ok) {
        showVisitorMessage(reqData.error || "Unable to submit access request.", true);
        return;
      }

      showVisitorMessage(reqData.message || "Access request sent to the owner. Use Check Approval after approval.");
      refreshRequestList();
    });

    document.getElementById("check-btn").addEventListener("click", tryUnlock);
    return;
  }

  visitorCard.innerHTML = `
    ${basePreview}
    <p class="meta">This link is open to anyone with the URL.</p>
    <div id="restricted-zone" class="stack"></div>
    <p id="visitor-message" class="meta"></p>
  `;
  await renderProtectedExperience(id, data, "");
}

async function refreshRequestList() {
  const response = await fetch("/api/documents");
  const data = await response.json();
  const requests = data.requests || [];

  if (!requests.length) {
    requestList.innerHTML = `<div class="empty-state">No access requests yet. Restricted link requests will appear here.</div>`;
    return;
  }

  requestList.innerHTML = requests
    .map(
      (request) => `
        <article class="request-item">
          <h3>${escapeHtml(request.documentTitle)}</h3>
          <p><strong>Email:</strong> ${escapeHtml(request.email)}</p>
          <p><strong>Status:</strong> ${escapeHtml(request.status)}</p>
          <p class="meta">${new Date(request.createdAt).toLocaleString()}</p>
          <div class="action-row">
            <button class="secondary-btn" type="button" data-request-id="${request.id}" data-status="approved">Approve</button>
            <button class="ghost-btn" type="button" data-request-id="${request.id}" data-status="rejected">Reject</button>
          </div>
        </article>
      `
    )
    .join("");

  requestList.querySelectorAll("button[data-request-id]").forEach((button) => {
    button.addEventListener("click", async () => {
      const requestId = button.dataset.requestId;
      const status = button.dataset.status;
      const response = await fetch(`/api/requests/${requestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status })
      });
      if (response.ok) {
        refreshRequestList();
      }
    });
  });
}

function showOwnerMessage(message, isError = false) {
  ownerResult.classList.remove("hidden");
  ownerResult.innerHTML = `<strong>${isError ? "Action needed" : "Update"}</strong><p>${escapeHtml(message)}</p>`;
}

function showVisitorMessage(message, isError = false) {
  const node = document.getElementById("visitor-message");
  if (node) {
    node.textContent = message;
    node.style.color = isError ? "#a33d2a" : "#2d7f5e";
  }
}

async function renderProtectedExperience(id, data, email) {
  await renderPreviewZone(id, email);
  renderDownloadZone(id, data, email);
}

async function renderPreviewZone(id, email) {
  const zone = document.getElementById("restricted-zone");
  if (!zone) {
    return;
  }

  zone.innerHTML = `<div class="empty-state">Loading document preview...</div>`;

  const query = email ? `?email=${encodeURIComponent(email)}` : "";
  const response = await fetch(`/api/documents/${id}/content${query}`);
  const payload = await response.json();

  if (!response.ok) {
    zone.innerHTML = `<div class="empty-state">${escapeHtml(payload.error || "Unable to load document preview.")}</div>`;
    return;
  }

  zone.innerHTML = buildPreviewMarkup(payload.preview);
}

function renderDownloadZone(id, data, email) {
  const zone = document.getElementById("restricted-zone");
  if (!zone) {
    return;
  }

  zone.insertAdjacentHTML("beforeend", `
    <div class="stack">
      ${
        data.downloadMode === "with-password"
          ? `
            <label>
              Download password
              <input type="password" id="download-password" placeholder="Enter the shared passkey" />
            </label>
          `
          : ""
      }
      <button class="primary-btn" type="button" id="download-btn">Download Document</button>
    </div>
  `);

  document.getElementById("download-btn").addEventListener("click", async () => {
    const passwordField = document.getElementById("download-password");
    const password = passwordField ? passwordField.value : "";
    const params = new URLSearchParams();
    if (password) {
      params.set("password", password);
    }
    if (email) {
      params.set("email", email);
    }
    const query = params.toString();
    const response = await fetch(`/api/download/${id}${query ? `?${query}` : ""}`);

    if (!response.ok) {
      const data = await response.json();
      showVisitorMessage(data.error || "Download failed.", true);
      return;
    }

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = data.fileName || state.activeDocumentMeta?.fileName || "document";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
    showVisitorMessage("Download started.");
  });
}

function fileToPayload(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      resolve({
        fileName: file.name,
        mimeType: file.type || "application/octet-stream",
        fileContent: result.split(",")[1]
      });
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function utf8ToBase64(value) {
  return btoa(unescape(encodeURIComponent(value)));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => {
    const map = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    };
    return map[char];
  });
}

function buildPreviewMarkup(preview) {
  if (!preview) {
    return `<div class="empty-state">Preview is not available.</div>`;
  }

  if (preview.kind === "text") {
    return `
      <div class="preview-card">
        <div class="preview-head">Document Preview</div>
        <pre class="preview-text">${escapeHtml(preview.content)}</pre>
      </div>
    `;
  }

  if (preview.kind === "image") {
    return `
      <div class="preview-card">
        <div class="preview-head">Image Preview</div>
        <img class="preview-image" src="${preview.dataUrl}" alt="Shared document preview" />
      </div>
    `;
  }

  if (preview.kind === "pdf") {
    return `
      <div class="preview-card">
        <div class="preview-head">PDF Preview</div>
        <iframe class="preview-frame" src="${preview.dataUrl}" title="PDF preview"></iframe>
      </div>
    `;
  }

  return `<div class="empty-state">${escapeHtml(preview.message || "Preview is not available for this file type.")}</div>`;
}
