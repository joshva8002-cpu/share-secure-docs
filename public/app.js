const state = {
  mode: "write",
  importedFile: null,
  activeDocumentId: new URLSearchParams(window.location.search).get("doc"),
  activeDocumentMeta: null,
  authRole: "owner",
  authMode: "signup",
  currentUser: null
};

const authForm = document.getElementById("auth-form");
const authMessage = document.getElementById("auth-message");
const authSubmitBtn = document.getElementById("auth-submit-btn");
const nameWrap = document.getElementById("name-wrap");
const sessionHeading = document.getElementById("session-heading");
const sessionCopy = document.getElementById("session-copy");
const sessionUserCard = document.getElementById("session-user-card");
const sessionRoleBadge = document.getElementById("session-role-badge");
const sessionEmailBadge = document.getElementById("session-email-badge");
const logoutBtn = document.getElementById("logout-btn");

const ownerPanel = document.getElementById("owner-panel");
const requestsPanel = document.getElementById("requests-panel");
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

async function init() {
  bindAuthSwitches();
  bindOwnerModeButtons();
  bindPasswordToggle();
  bindFileImport();
  authForm.addEventListener("submit", handleAuthSubmit);
  ownerForm.addEventListener("submit", handleOwnerSubmit);
  logoutBtn.addEventListener("click", handleLogout);
  syncAuthForm();
  await loadSession();
}

function bindAuthSwitches() {
  document.querySelectorAll("#role-switch .mode-btn").forEach((button) => {
    button.addEventListener("click", () => {
      state.authRole = button.dataset.role;
      document.querySelectorAll("#role-switch .mode-btn").forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
      syncAuthForm();
      renderLayout();
    });
  });

  document.querySelectorAll("#auth-switch .mode-btn").forEach((button) => {
    button.addEventListener("click", () => {
      state.authMode = button.dataset.authMode;
      document.querySelectorAll("#auth-switch .mode-btn").forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
      syncAuthForm();
    });
  });
}

function bindOwnerModeButtons() {
  document.querySelectorAll('[data-mode]').forEach((button) => {
    button.addEventListener("click", () => {
      state.mode = button.dataset.mode;
      document.querySelectorAll('[data-mode]').forEach((item) => item.classList.remove("active"));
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
  fileInput.addEventListener("change", (event) => {
    const [file] = event.target.files;
    state.importedFile = file || null;
  });
}

function syncAuthForm() {
  const signupMode = state.authMode === "signup";
  nameWrap.classList.toggle("hidden", !signupMode);
  document.getElementById("role-switch").classList.toggle("hidden", !signupMode);
  authSubmitBtn.textContent = signupMode ? "Create Account" : "Log In";
}

async function loadSession() {
  const response = await fetch("/api/auth/me");
  const data = await response.json();
  state.currentUser = data.user || null;
  renderLayout();
}

function renderLayout() {
  const user = state.currentUser;
  const isOwner = user?.role === "owner";
  const isVisitor = user?.role === "visitor";

  if (user) {
    sessionHeading.textContent = `${user.name} is signed in`;
    sessionCopy.textContent =
      user.role === "owner"
        ? "Owner dashboard is unlocked. You can create links and manage requests."
        : "Visitor account is active. Open a shared link or request access to continue.";
    sessionUserCard.classList.remove("hidden");
    sessionRoleBadge.textContent = user.role === "owner" ? "Owner account" : "Visitor account";
    sessionEmailBadge.textContent = user.email;
  } else {
    sessionHeading.textContent = "No active session";
    sessionCopy.textContent = "Sign up or log in to unlock the owner dashboard or visitor document access.";
    sessionUserCard.classList.add("hidden");
  }

  ownerPanel.classList.toggle("hidden", !isOwner);
  requestsPanel.classList.toggle("hidden", !isOwner);

  if (isOwner) {
    refreshOwnerData();
  } else {
    requestList.innerHTML = `<div class="empty-state">Log in as an owner to manage access requests.</div>`;
  }

  renderVisitorState(isVisitor);
}

function renderVisitorState(isVisitor) {
  if (!state.activeDocumentId) {
    visitorEmpty.classList.remove("hidden");
    visitorCard.classList.add("hidden");
    visitorEmpty.textContent = isVisitor
      ? "Open a generated link to view the shared document here."
      : "Open a generated link and log in with a visitor account to continue.";
    return;
  }

  if (!isVisitor && state.currentUser?.role !== "owner") {
    visitorEmpty.classList.remove("hidden");
    visitorCard.classList.add("hidden");
    visitorEmpty.textContent = "This shared document needs a visitor account. Sign up or log in as visitor.";
    return;
  }

  loadSharedDocument(state.activeDocumentId);
}

async function handleAuthSubmit(event) {
  event.preventDefault();

  const name = document.getElementById("auth-name").value.trim();
  const email = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;
  const endpoint = state.authMode === "signup" ? "/api/auth/signup" : "/api/auth/login";

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      role: state.authRole,
      name,
      email,
      password
    })
  });

  const data = await response.json();
  if (!response.ok) {
    showAuthMessage(data.error || "Unable to continue.", true);
    return;
  }

  authForm.reset();
  state.currentUser = data.user;
  showAuthMessage(
    state.authMode === "signup"
      ? `Account created as ${state.authRole}.`
      : `Logged in as ${data.user.role}.`
  );
  renderLayout();
}

async function handleLogout() {
  await fetch("/api/auth/logout", { method: "POST" });
  state.currentUser = null;
  visitorCard.classList.add("hidden");
  ownerResult.classList.add("hidden");
  renderLayout();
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
    <p>Your document is saved. Share this link with visitors who have visitor accounts.</p>
    <div class="badge-row">
      <span class="badge">${data.document.accessType === "restricted" ? "Restricted access" : "Visitor login access"}</span>
      <span class="badge warn">${data.document.downloadMode === "with-password" ? "Password needed for download" : "Download without password"}</span>
    </div>
    <div class="link-box">
      <input type="text" value="${shareLink}" readonly />
      <button class="secondary-btn" type="button" id="copy-link-btn">Copy Link</button>
    </div>
    ${passwordNote}
  `;

  document.getElementById("copy-link-btn").addEventListener("click", async () => {
    await navigator.clipboard.writeText(shareLink);
    showOwnerMessage("Share link copied to clipboard.");
  });

  ownerForm.reset();
  state.importedFile = null;
  passwordWrap.classList.add("hidden");
  await refreshOwnerData();
}

async function refreshOwnerData() {
  if (state.currentUser?.role !== "owner") {
    return;
  }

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
          <p><strong>Visitor:</strong> ${escapeHtml(request.requesterName || "Visitor")}</p>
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
        await refreshOwnerData();
      }
    });
  });
}

async function loadSharedDocument(id) {
  const response = await fetch(`/api/documents/${id}`);
  const data = await response.json();

  visitorEmpty.classList.add("hidden");
  visitorCard.classList.remove("hidden");

  if (!response.ok) {
    visitorCard.innerHTML = `<div class="empty-state">${escapeHtml(data.error || "Unable to load this shared document.")}</div>`;
    return;
  }

  state.activeDocumentMeta = data;

  const basePreview = `
    <div class="doc-preview">
      <strong>${escapeHtml(data.title)}</strong>
      <p>${escapeHtml(data.description || "No description provided.")}</p>
      <div class="badge-row">
        <span class="badge">${data.accessType === "restricted" ? "Restricted access" : "Logged-in visitor access"}</span>
        <span class="badge warn">${data.downloadMode === "with-password" ? "Password download" : "Direct download"}</span>
      </div>
      <p class="meta">Shared by ${escapeHtml(data.ownerName || "Owner")}</p>
    </div>
  `;

  if (!state.currentUser) {
    visitorCard.innerHTML = `${basePreview}<div class="empty-state">Please log in with a visitor account to continue.</div>`;
    return;
  }

  if (state.currentUser.role === "owner") {
    if (state.currentUser.id === data.ownerId) {
      visitorCard.innerHTML = `
        ${basePreview}
        <p class="meta">You are the owner of this document. Owner preview is available below.</p>
        <div id="restricted-zone" class="stack"></div>
        <p id="visitor-message" class="meta"></p>
      `;
      await renderProtectedExperience(id, data);
      return;
    }

    visitorCard.innerHTML = `${basePreview}<div class="empty-state">Log in with a visitor account to open another owner's shared link.</div>`;
    return;
  }

  if (data.accessType === "restricted") {
    visitorCard.innerHTML = `
      ${basePreview}
      <div class="stack">
        <p class="meta">This document is restricted. Request access with your visitor account email.</p>
        <div class="auth-status-inline">
          <span class="badge">${escapeHtml(state.currentUser.email)}</span>
        </div>
        <div class="action-row">
          <button class="secondary-btn" type="button" id="request-btn">Request Access</button>
          <button class="ghost-btn" type="button" id="check-btn">Check Approval</button>
        </div>
        <div id="restricted-zone" class="stack"></div>
        <p id="visitor-message" class="meta"></p>
      </div>
    `;

    document.getElementById("request-btn").addEventListener("click", async () => {
      const reqResponse = await fetch("/api/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentId: id })
      });

      const reqData = await reqResponse.json();
      if (!reqResponse.ok) {
        showVisitorMessage(reqData.error || "Unable to submit access request.", true);
        return;
      }

      showVisitorMessage(reqData.message || "Access request sent to the owner.");
    });

    document.getElementById("check-btn").addEventListener("click", async () => {
      const statusResponse = await fetch(`/api/access-status?documentId=${encodeURIComponent(id)}`);
      const statusData = await statusResponse.json();

      if (statusData.status === "approved") {
        showVisitorMessage("Access approved. You can now preview and download the document.");
        await renderProtectedExperience(id, data);
      } else if (statusData.status === "pending") {
        showVisitorMessage("Your request is still pending owner approval.", true);
      } else if (statusData.status === "rejected") {
        showVisitorMessage("Owner rejected this access request.", true);
      } else {
        showVisitorMessage("Send a request first, then check again after owner approval.", true);
      }
    });
    return;
  }

  visitorCard.innerHTML = `
    ${basePreview}
    <p class="meta">This document is open for logged-in visitor accounts.</p>
    <div id="restricted-zone" class="stack"></div>
    <p id="visitor-message" class="meta"></p>
  `;
  await renderProtectedExperience(id, data);
}

async function renderProtectedExperience(id, data) {
  await renderPreviewZone(id);
  renderDownloadZone(id, data);
}

async function renderPreviewZone(id) {
  const zone = document.getElementById("restricted-zone");
  if (!zone) {
    return;
  }

  zone.innerHTML = `<div class="empty-state">Loading document preview...</div>`;
  const response = await fetch(`/api/documents/${id}/content`);
  const payload = await response.json();

  if (!response.ok) {
    zone.innerHTML = `<div class="empty-state">${escapeHtml(payload.error || "Unable to load document preview.")}</div>`;
    return;
  }

  zone.innerHTML = buildPreviewMarkup(payload.preview);
}

function renderDownloadZone(id, data) {
  const zone = document.getElementById("restricted-zone");
  if (!zone) {
    return;
  }

  zone.insertAdjacentHTML(
    "beforeend",
    `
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
    `
  );

  document.getElementById("download-btn").addEventListener("click", async () => {
    const passwordField = document.getElementById("download-password");
    const password = passwordField ? passwordField.value : "";
    const params = new URLSearchParams();
    if (password) {
      params.set("password", password);
    }

    const response = await fetch(`/api/download/${id}${params.toString() ? `?${params}` : ""}`);
    if (!response.ok) {
      const payload = await response.json();
      showVisitorMessage(payload.error || "Download failed.", true);
      return;
    }

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = state.activeDocumentMeta?.fileName || "document";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
    showVisitorMessage("Download started.");
  });
}

function showAuthMessage(message, isError = false) {
  authMessage.classList.remove("hidden");
  authMessage.innerHTML = `<strong>${isError ? "Action needed" : "Update"}</strong><p>${escapeHtml(message)}</p>`;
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
