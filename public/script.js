const API = {
  tokenKey: "cronicas_token_v3",
  userKey: "cronicas_user_v3",
};

const attributeInfo = {
  strength:
    "Aumenta dano físico, capacidade de empurrar, erguer e romper obstáculos.",
  agility:
    "Melhora esquiva, velocidade, furtividade e precisão com movimentos rápidos.",
  intelligence:
    "Aumenta dano mágico, análise, raciocínio e uso de conhecimento avançado.",
  perception:
    "Ajuda a encontrar pistas, armadilhas, segredos e perceber ameaças cedo.",
  charisma: "Melhora negociação, persuasão, liderança e interações sociais.",
  vigor: "Aumenta vida máxima, resistência física e tolerância a ferimentos.",
};

const state = {
  token: localStorage.getItem(API.tokenKey) || "",
  user: JSON.parse(localStorage.getItem(API.userKey) || "null"),
  socket: null,
  characters: [],
  campaigns: [],
  selectedCampaign: null,
  selectedCampaignId: null,
  attributes: {
    strength: 8,
    agility: 8,
    intelligence: 8,
    perception: 8,
    charisma: 8,
    vigor: 8,
  },
  pointsLeft: 24,
};

function $(selector) {
  return document.querySelector(selector);
}

function escapeHTML(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

async function request(url, options = {}) {
  const config = {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  };

  if (state.token) {
    config.headers.Authorization = `Bearer ${state.token}`;
  }

  const response = await fetch(url, config);
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || "Erro na requisição.");
  }

  return data;
}

function toast(message, type = "info", title = "Crônicas do Véu") {
  const div = document.createElement("div");
  div.className = `toast ${type}`;
  div.innerHTML = `<strong>${escapeHTML(title)}</strong><p>${escapeHTML(message)}</p>`;
  $("#toastContainer").appendChild(div);
  setTimeout(() => div.remove(), 3200);
}

function showModal(html) {
  $("#modalBody").innerHTML = html;
  $("#modal").classList.remove("hidden");
}

function closeModal() {
  $("#modal").classList.add("hidden");
}
$("#modalClose").addEventListener("click", closeModal);
$("#modal").addEventListener("click", (event) => {
  if (event.target.id === "modal") closeModal();
});

function setAuthTab(tab) {
  document.querySelectorAll(".tab-button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.authTab === tab);
  });
  $("#loginForm").classList.toggle("hidden", tab !== "login");
  $("#registerForm").classList.toggle("hidden", tab !== "register");
}

document.querySelectorAll(".tab-button").forEach((btn) => {
  btn.addEventListener("click", () => setAuthTab(btn.dataset.authTab));
});

async function handleRegister(event) {
  event.preventDefault();
  try {
    const data = await request("/api/register", {
      method: "POST",
      body: JSON.stringify({
        displayName: $("#registerName").value.trim(),
        email: $("#registerEmail").value.trim(),
        password: $("#registerPassword").value,
      }),
    });
    loginState(data);
    toast("Conta criada com sucesso.", "success", "Conta");
  } catch (error) {
    toast(error.message, "error", "Conta");
  }
}

async function handleLogin(event) {
  event.preventDefault();
  try {
    const data = await request("/api/login", {
      method: "POST",
      body: JSON.stringify({
        email: $("#loginEmail").value.trim(),
        password: $("#loginPassword").value,
      }),
    });
    loginState(data);
    toast("Login realizado.", "success", "Conta");
  } catch (error) {
    toast(error.message, "error", "Conta");
  }
}

function loginState(data) {
  state.token = data.token;
  state.user = data.user;
  localStorage.setItem(API.tokenKey, state.token);
  localStorage.setItem(API.userKey, JSON.stringify(state.user));
  initSocket();
  refreshUIAfterAuth();
}

function logout() {
  if (state.socket) {
    state.socket.disconnect();
    state.socket = null;
  }
  state.token = "";
  state.user = null;
  state.characters = [];
  state.campaigns = [];
  state.selectedCampaign = null;
  state.selectedCampaignId = null;
  localStorage.removeItem(API.tokenKey);
  localStorage.removeItem(API.userKey);
  refreshUIAfterAuth();
}

$("#loginForm").addEventListener("submit", handleLogin);
$("#registerForm").addEventListener("submit", handleRegister);
$("#logoutButton").addEventListener("click", logout);

function initSocket() {
  if (state.socket || !window.io) return;

  state.socket = window.io();
  state.socket.on("campaign_updated", (campaign) => {
    updateCampaignInState(campaign);
    if (state.selectedCampaignId === campaign.id) {
      state.selectedCampaign = campaign;
      renderAdventureDetail();
    }
    renderCampaignLists();
  });
}

function refreshUIAfterAuth() {
  const logged = !!state.token && !!state.user;
  $("#authView").classList.toggle("hidden", logged);
  $("#appView").classList.toggle("hidden", !logged);

  if (!logged) return;

  $("#currentUserName").textContent = state.user.displayName;
  $("#currentUserEmail").textContent = state.user.email;
  loadAll();
}

document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => openPage(btn.dataset.page));
});

document.querySelectorAll("[data-open-page]").forEach((btn) => {
  btn.addEventListener("click", () => openPage(btn.dataset.openPage));
});

function openPage(page) {
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.page === page);
  });
  document.querySelectorAll(".page").forEach((section) => {
    section.classList.toggle("active", section.id === `page-${page}`);
  });

  if (page === "adventure") {
    renderAdventureSidebar();
    renderAdventureDetail();
  }
}

function initAttributeControls() {
  const box = $("#attributeControls");
  box.innerHTML = Object.keys(state.attributes)
    .map(
      (key) => `
    <div class="attribute-item">
      <span>${attributeLabel(key)}</span>
      <button type="button" data-attr-minus="${key}">−</button>
      <strong id="attr_${key}">${state.attributes[key]}</strong>
      <button type="button" data-attr-plus="${key}">+</button>
    </div>
  `,
    )
    .join("");

  box.querySelectorAll("[data-attr-plus]").forEach((btn) => {
    btn.addEventListener("click", () =>
      changeAttribute(btn.dataset.attrPlus, 1),
    );
  });
  box.querySelectorAll("[data-attr-minus]").forEach((btn) => {
    btn.addEventListener("click", () =>
      changeAttribute(btn.dataset.attrMinus, -1),
    );
  });

  $("#attributeDescriptions").innerHTML = Object.entries(attributeInfo)
    .map(
      ([key, value]) =>
        `<li><strong>${attributeLabel(key)}:</strong> ${escapeHTML(value)}</li>`,
    )
    .join("");
}

function attributeLabel(key) {
  return (
    {
      strength: "Força",
      agility: "Agilidade",
      intelligence: "Inteligência",
      perception: "Percepção",
      charisma: "Carisma",
      vigor: "Vigor",
    }[key] || key
  );
}

function changeAttribute(key, delta) {
  if (delta > 0 && state.pointsLeft <= 0) {
    toast("Você não tem mais pontos para distribuir.", "error", "Atributos");
    return;
  }

  if (delta < 0 && state.attributes[key] <= 5) return;

  state.attributes[key] += delta;
  state.pointsLeft -= delta;
  updateAttributeUI();
  updateCharacterPreview();
}

function updateAttributeUI() {
  Object.keys(state.attributes).forEach((key) => {
    const el = $(`#attr_${key}`);
    if (el) el.textContent = state.attributes[key];
  });
  $("#pointsLeft").textContent = state.pointsLeft;
}

function updateCharacterPreview() {
  const name = $("#charName").value.trim() || "Seu personagem";
  const race = $("#charRace").value;
  const className = $("#charClass").value;
  const story = $("#charStory").value.trim() || "A história aparecerá aqui.";
  const appearance =
    $("#charAppearance").value.trim() ||
    "A aparência do personagem será mostrada aqui.";
  const initials = name
    .split(" ")
    .map((item) => item[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  $("#characterPreview").innerHTML = `
    <div class="preview-silhouette">${escapeHTML(initials || "PC")}</div>
    <h4>${escapeHTML(name)}</h4>
    <div class="preview-lines">
      <div><strong>${escapeHTML(race)}</strong> • ${escapeHTML(className)}</div>
      <div><strong>Visual:</strong> ${escapeHTML(appearance)}</div>
      <div><strong>História:</strong> ${escapeHTML(story)}</div>
      <div><strong>Atributos:</strong> For ${state.attributes.strength}, Agi ${state.attributes.agility}, Int ${state.attributes.intelligence}, Per ${state.attributes.perception}, Car ${state.attributes.charisma}, Vig ${state.attributes.vigor}</div>
    </div>
  `;
}

[
  "#charName",
  "#charRace",
  "#charClass",
  "#charStory",
  "#charAppearance",
].forEach((selector) => {
  document.addEventListener("input", (event) => {
    if (event.target.matches(selector)) updateCharacterPreview();
  });
  document.addEventListener("change", (event) => {
    if (event.target.matches(selector)) updateCharacterPreview();
  });
});

function resetCharacterForm() {
  $("#characterForm").reset();
  state.attributes = {
    strength: 8,
    agility: 8,
    intelligence: 8,
    perception: 8,
    charisma: 8,
    vigor: 8,
  };
  state.pointsLeft = 24;
  updateAttributeUI();
  updateCharacterPreview();
}

async function createCharacter(event) {
  event.preventDefault();
  try {
    const character = await request("/api/characters", {
      method: "POST",
      body: JSON.stringify({
        name: $("#charName").value.trim(),
        race: $("#charRace").value,
        className: $("#charClass").value,
        origin: $("#charOrigin").value.trim(),
        story: $("#charStory").value.trim(),
        appearance: $("#charAppearance").value.trim(),
        attributes: state.attributes,
      }),
    });

    state.characters.push(character);
    renderCharacters();
    populateCharacterSelects();
    resetCharacterForm();
    toast(
      "Personagem criado e formulário reiniciado.",
      "success",
      "Personagens",
    );
  } catch (error) {
    toast(error.message, "error", "Personagens");
  }
}

$("#characterForm").addEventListener("submit", createCharacter);

function renderCharacters() {
  const list = $("#characterList");
  $("#characterCount").textContent = state.characters.length;

  if (!state.characters.length) {
    list.className = "stack-list empty";
    list.innerHTML = "<p>Nenhum personagem criado ainda.</p>";
    return;
  }

  list.className = "stack-list";
  list.innerHTML = state.characters
    .map(
      (character) => `
    <article class="list-card">
      <h4>${escapeHTML(character.name)}</h4>
      <small>${escapeHTML(character.race)} • ${escapeHTML(character.className)} • Nível ${character.level}</small>
      <p>${escapeHTML(character.appearance || "Sem aparência detalhada.")}</p>
      <div class="list-actions">
        <button class="tiny-btn" data-char-stats="${character.id}">Estatísticas</button>
      </div>
    </article>
  `,
    )
    .join("");

  list.querySelectorAll("[data-char-stats]").forEach((btn) => {
    btn.addEventListener("click", () =>
      openCharacterStats(btn.dataset.charStats),
    );
  });
}

function openCharacterStats(id) {
  const character = state.characters.find((item) => item.id === id);
  if (!character) return;

  showModal(`
    <h2>${escapeHTML(character.name)}</h2>
    <p><strong>Raça:</strong> ${escapeHTML(character.race)} • <strong>Classe:</strong> ${escapeHTML(character.className)}</p>
    <p><strong>Origem:</strong> ${escapeHTML(character.origin || "Não informada")}</p>
    <p><strong>Vida:</strong> ${character.hp}/${character.maxHp} • <strong>Mana:</strong> ${character.mana}/${character.maxMana}</p>
    <p><strong>História:</strong> ${escapeHTML(character.story || "Sem história.")}</p>
    <p><strong>Aparência:</strong> ${escapeHTML(character.appearance || "Sem aparência detalhada.")}</p>
    <div class="subtle">
      <h4>Atributos</h4>
      <ul>
        ${Object.entries(character.attributes)
          .map(
            ([key, value]) =>
              `<li><strong>${attributeLabel(key)}:</strong> ${value}</li>`,
          )
          .join("")}
      </ul>
    </div>
  `);
}

function populateCharacterSelects() {
  const selects = ["#hostCharacterSelect", "#joinCharacterSelect"];
  selects.forEach((selector) => {
    const el = $(selector);
    if (!el) return;

    if (!state.characters.length) {
      el.innerHTML = `<option value="">Crie um personagem primeiro</option>`;
      return;
    }

    el.innerHTML = state.characters
      .map(
        (character) =>
          `<option value="${character.id}">${escapeHTML(character.name)} — ${escapeHTML(character.className)}</option>`,
      )
      .join("");
  });
}

async function createCampaign(event) {
  event.preventDefault();

  const playersNeeded = Number($("#campaignPlayersNeeded").value);
  const invitesRaw = $("#campaignInvites").value.trim();
  const inviteCount = invitesRaw
    ? invitesRaw
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean).length
    : 0;

  if (playersNeeded > 1 && inviteCount !== playersNeeded - 1) {
    toast(
      `Para ${playersNeeded} jogadores, informe exatamente ${playersNeeded - 1} convite(s).`,
      "error",
      "Campanhas",
    );
    return;
  }

  try {
    const campaign = await request("/api/campaigns", {
      method: "POST",
      body: JSON.stringify({
        name: $("#campaignName").value.trim(),
        description: $("#campaignDescription").value.trim(),
        theme: $("#campaignTheme").value,
        imageStyle: $("#campaignImageStyle").value,
        duration: $("#campaignDuration").value,
        difficulty: $("#campaignDifficulty").value,
        playersNeeded,
        invitedUsers: invitesRaw,
        hostCharacterId: $("#hostCharacterSelect").value,
      }),
    });

    state.campaigns.push(campaign);
    renderCampaignLists();
    $("#campaignForm").reset();
    populateCharacterSelects();
    toast("Campanha criada e formulário reiniciado.", "success", "Campanhas");
  } catch (error) {
    toast(error.message, "error", "Campanhas");
  }
}

$("#campaignForm").addEventListener("submit", createCampaign);

function renderCampaignLists() {
  $("#campaignCount").textContent = state.campaigns.length;
  const html = state.campaigns.length
    ? state.campaigns
        .map(
          (campaign) => `
        <article class="list-card">
          <h4>${escapeHTML(campaign.name)}</h4>
          <small>${escapeHTML(campaign.theme)} • ${campaign.playersNeeded} jogador(es) • ${campaign.started ? "Em andamento" : "Aguardando lobby"}</small>
          <p>${escapeHTML(campaign.description || "Sem descrição.")}</p>
          <div class="list-actions">
            <button class="tiny-btn" data-camp-open="${campaign.id}">Abrir</button>
            <button class="tiny-btn" data-camp-stats="${campaign.id}">Estatísticas</button>
          </div>
        </article>
      `,
        )
        .join("")
    : "<p>Nenhuma campanha criada ainda.</p>";

  ["#campaignList", "#adventureCampaignList"].forEach((selector) => {
    const list = $(selector);
    list.className = state.campaigns.length ? "stack-list" : "stack-list empty";
    list.innerHTML = html;
  });

  document.querySelectorAll("[data-camp-open]").forEach((btn) => {
    btn.addEventListener("click", () => {
      openPage("adventure");
      loadCampaignDetail(btn.dataset.campOpen);
    });
  });

  document.querySelectorAll("[data-camp-stats]").forEach((btn) => {
    btn.addEventListener("click", () =>
      openCampaignStats(btn.dataset.campStats),
    );
  });
}

function renderAdventureSidebar() {
  renderCampaignLists();
}

function openCampaignStats(id) {
  const campaign = state.campaigns.find((item) => item.id === id);
  if (!campaign) return;

  showModal(`
    <h2>${escapeHTML(campaign.name)}</h2>
    <p><strong>Tema:</strong> ${escapeHTML(campaign.theme)} • <strong>Estilo de imagem:</strong> ${escapeHTML(campaign.imageStyle)}</p>
    <p><strong>Duração:</strong> ${escapeHTML(campaign.duration)} • <strong>Dificuldade:</strong> ${escapeHTML(campaign.difficulty)}</p>
    <p><strong>Jogadores necessários:</strong> ${campaign.playersNeeded}</p>
    <p><strong>Status:</strong> ${campaign.started ? "Em andamento" : "No lobby"}</p>
    <p><strong>Resumo da história até agora:</strong> ${escapeHTML(campaign.summary || "Ainda sem resumo.")}</p>
    <div class="subtle">
      <h4>Participantes</h4>
      <ul>
        ${(campaign.participants || []).map((item) => `<li>${escapeHTML(item.displayName)} — ${escapeHTML(item.characterSnapshot?.name || "sem personagem")} (${item.ready ? "pronto" : "não pronto"})</li>`).join("")}
      </ul>
    </div>
  `);
}

async function loadCampaignDetail(id) {
  try {
    const campaign = await request(`/api/campaigns/${id}`);
    state.selectedCampaignId = id;
    state.selectedCampaign = campaign;
    if (state.socket) state.socket.emit("join_campaign_room", id);
    renderAdventureDetail();
  } catch (error) {
    toast(error.message, "error", "Aventura");
  }
}

function updateCampaignInState(campaign) {
  const index = state.campaigns.findIndex((item) => item.id === campaign.id);
  if (index >= 0) state.campaigns[index] = campaign;
  else state.campaigns.push(campaign);
}

function renderAdventureDetail() {
  const root = $("#adventureDetail");
  const campaign = state.selectedCampaign;

  if (!campaign) {
    root.className = "card panel adventure-detail empty";
    root.innerHTML =
      "<p>Selecione uma campanha para abrir o lobby ou a aventura.</p>";
    return;
  }

  root.className = "card panel adventure-detail";
  root.innerHTML = `
    <div class="detail-grid">
      <div>
        <div class="row-between">
          <div>
            <span class="eyebrow">CAMPANHA SELECIONADA</span>
            <h2>${escapeHTML(campaign.name)}</h2>
          </div>
          <div class="list-actions">
            <span class="tag">${escapeHTML(campaign.theme)}</span>
            <span class="tag">${escapeHTML(campaign.imageStyle)}</span>
            <span class="tag">${campaign.started ? "Em andamento" : "Lobby"}</span>
          </div>
        </div>

        <div class="status-grid">
          <div class="status-box">
            <strong>Capítulo</strong>
            <small>${campaign.chapter}/${campaign.totalChapters}</small>
          </div>
          <div class="status-box">
            <strong>Jogadores</strong>
            <small>${campaign.participants.length}/${campaign.playersNeeded}</small>
          </div>
          <div class="status-box">
            <strong>Dificuldade</strong>
            <small>${escapeHTML(campaign.difficulty)}</small>
          </div>
        </div>

        <div class="summary-box">
          <h3>Resumo da campanha</h3>
          <p>${escapeHTML(campaign.summary || "Ainda não há resumo.")}</p>
          <p><strong>Descrição:</strong> ${escapeHTML(campaign.description || "Sem descrição.")}</p>
        </div>
      </div>

      ${renderLobbySection(campaign)}
      ${campaign.started ? renderStorySection(campaign) : ""}
      <div class="side-box">
        <h3>Diário da campanha</h3>
        <div class="log-list">
          ${
            (campaign.log || [])
              .slice()
              .reverse()
              .map(
                (item) =>
                  `<div class="log-item">${escapeHTML(item.text)}</div>`,
              )
              .join("") || `<div class="log-item">Nenhum evento ainda.</div>`
          }
        </div>
      </div>
    </div>
  `;

  wireAdventureActions();
}

function renderLobbySection(campaign) {
  const me = campaign.participants.find(
    (item) => item.userId === state.user.id,
  );
  const canJoin = !me && campaign.participants.length < campaign.playersNeeded;
  const everyoneReady =
    campaign.participants.length === campaign.playersNeeded &&
    campaign.participants.every((item) => item.ready);

  return `
    <div class="lobby-box">
      <div class="row-between">
        <h3>Lobby e participantes</h3>
        <div class="list-actions">
          <button class="tiny-btn" data-refresh-image="${campaign.id}">Gerar imagem IA</button>
          <button class="tiny-btn" data-leave-campaign="${campaign.id}">Sair da tela</button>
        </div>
      </div>

      <div class="invite-box">
        <p><strong>Código de convite:</strong> ${escapeHTML(campaign.inviteCode)}</p>
        <p><strong>Link de convite:</strong> ${escapeHTML(campaign.inviteLink)}</p>
        <p><strong>Contas convidadas:</strong> ${(campaign.invitedUsers || []).length ? campaign.invitedUsers.map(escapeHTML).join(", ") : "Nenhuma"}</p>
      </div>

      <div class="party-list">
        ${(campaign.participants || [])
          .map(
            (item) => `
          <div class="party-item">
            <strong>${escapeHTML(item.displayName)}</strong>
            <small>${escapeHTML(item.characterSnapshot?.name || "sem personagem")} • ${escapeHTML(item.characterSnapshot?.className || "classe")}</small>
            <div class="${item.ready ? "ready" : "not-ready"}">${item.ready ? "Pronto" : "Não pronto"}</div>
          </div>
        `,
          )
          .join("")}
      </div>

      ${
        canJoin
          ? `
        <div class="story-actions">
          <label>
            <span>Escolha um personagem seu para entrar</span>
            <select id="joinCharacterSelect"></select>
          </label>
          <button class="btn primary" data-join-campaign="${campaign.id}">Entrar no lobby</button>
        </div>
      `
          : ""
      }

      ${
        me
          ? `
        <div class="story-actions">
          <button class="btn ghost" data-toggle-ready="${campaign.id}">
            ${me.ready ? "Cancelar pronto" : "Ficar pronto"}
          </button>
        </div>
      `
          : ""
      }

      ${
        campaign.hostUserId === state.user.id
          ? `
        <div class="story-actions">
          <button class="btn primary" data-start-campaign="${campaign.id}" ${everyoneReady ? "" : "disabled"}>
            Iniciar campanha
          </button>
          <small style="color: var(--muted);">
            A campanha só começa quando todos os convidados corretos tiverem entrado e estiverem prontos.
          </small>
        </div>
      `
          : ""
      }
    </div>
  `;
}

function renderStorySection(campaign) {
  const scene = campaign.currentScene || {};
  const awaiting = campaign.awaitingContinue;
  const image = scene.sceneImageUrl || "";
  const me = campaign.participants.find(
    (item) => item.userId === state.user.id,
  );
  const actorName = me?.characterSnapshot?.name || state.user.displayName;

  return `
    <div class="story-box">
      <div class="scene-image" style="background-image: linear-gradient(to top, rgba(9,9,13,.76), transparent 56%), url('${escapeHTML(image)}');">
        <div class="scene-meta">
          <strong>${escapeHTML(scene.title || "Cena atual")}</strong>
          <small>${escapeHTML(scene.location || "Local desconhecido")} • protagonista da ação atual: ${escapeHTML(actorName)}</small>
        </div>
      </div>

      <div class="story-text">
        ${escapeHTML(awaiting ? campaign.lastActionResult || "Resultado da ação." : scene.narration || "A narrativa aparecerá aqui.")}
      </div>

      <div class="story-actions">
        ${
          awaiting
            ? `
          <button class="btn primary" data-continue-campaign="${campaign.id}">Prosseguir</button>
        `
            : `
          <div class="choice-grid">
            ${(scene.choices || [])
              .map(
                (choice) => `
              <button class="choice-btn" data-action-choice="${campaign.id}" data-action-text="${escapeHTML(choice)}">${escapeHTML(choice)}</button>
            `,
              )
              .join("")}
          </div>
          <form class="inline-form" id="customActionForm">
            <input id="customActionInput" type="text" placeholder="Ou escreva sua própria ação..." />
            <button class="btn primary" type="submit">Agir</button>
          </form>
        `
        }
      </div>
    </div>
  `;
}

function wireAdventureActions() {
  populateCharacterSelects();

  document
    .querySelector("[data-join-campaign]")
    ?.addEventListener("click", async (event) => {
      const id = event.currentTarget.dataset.joinCampaign;
      try {
        const campaign = await request(`/api/campaigns/${id}/join`, {
          method: "POST",
          body: JSON.stringify({
            characterId: $("#joinCharacterSelect").value,
          }),
        });
        state.selectedCampaign = campaign;
        updateCampaignInState(campaign);
        renderAdventureDetail();
        renderCampaignLists();
        toast("Você entrou no lobby.", "success", "Aventura");
      } catch (error) {
        toast(error.message, "error", "Aventura");
      }
    });

  document
    .querySelector("[data-toggle-ready]")
    ?.addEventListener("click", async (event) => {
      const id = event.currentTarget.dataset.toggleReady;
      try {
        const campaign = await request(`/api/campaigns/${id}/ready`, {
          method: "POST",
        });
        state.selectedCampaign = campaign;
        updateCampaignInState(campaign);
        renderAdventureDetail();
        renderCampaignLists();
      } catch (error) {
        toast(error.message, "error", "Lobby");
      }
    });

  document
    .querySelector("[data-start-campaign]")
    ?.addEventListener("click", async (event) => {
      const id = event.currentTarget.dataset.startCampaign;
      try {
        const campaign = await request(`/api/campaigns/${id}/start`, {
          method: "POST",
        });
        state.selectedCampaign = campaign;
        updateCampaignInState(campaign);
        renderAdventureDetail();
        renderCampaignLists();
        toast("A campanha começou.", "success", "Aventura");
      } catch (error) {
        toast(error.message, "error", "Aventura");
      }
    });

  document
    .querySelector("[data-continue-campaign]")
    ?.addEventListener("click", async (event) => {
      const id = event.currentTarget.dataset.continueCampaign;
      try {
        const campaign = await request(`/api/campaigns/${id}/continue`, {
          method: "POST",
        });
        state.selectedCampaign = campaign;
        updateCampaignInState(campaign);
        renderAdventureDetail();
        renderCampaignLists();
      } catch (error) {
        toast(error.message, "error", "Aventura");
      }
    });

  document.querySelectorAll("[data-action-choice]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await submitAction(btn.dataset.actionChoice, btn.dataset.actionText);
    });
  });

  document
    .querySelector("#customActionForm")
    ?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const text = $("#customActionInput").value.trim();
      if (!text) return;
      await submitAction(state.selectedCampaign.id, text);
      $("#customActionInput").value = "";
    });

  document
    .querySelector("[data-refresh-image]")
    ?.addEventListener("click", async (event) => {
      const id = event.currentTarget.dataset.refreshImage;
      try {
        const campaign = await request(`/api/campaigns/${id}/generate-image`, {
          method: "POST",
        });
        state.selectedCampaign = campaign;
        updateCampaignInState(campaign);
        renderAdventureDetail();
        renderCampaignLists();
        toast("Imagem da cena atualizada.", "success", "Imagem");
      } catch (error) {
        toast(error.message, "error", "Imagem");
      }
    });

  document
    .querySelector("[data-leave-campaign]")
    ?.addEventListener("click", async (event) => {
      const id = event.currentTarget.dataset.leaveCampaign;
      try {
        await request(`/api/campaigns/${id}/leave`, { method: "POST" });
        toast("O progresso foi salvo automaticamente.", "info", "Aventura");
      } catch (error) {
        toast(error.message, "error", "Aventura");
      }
    });
}

async function submitAction(campaignId, actionText) {
  try {
    const campaign = await request(`/api/campaigns/${campaignId}/action`, {
      method: "POST",
      body: JSON.stringify({ action: actionText }),
    });
    state.selectedCampaign = campaign;
    updateCampaignInState(campaign);
    renderAdventureDetail();
    renderCampaignLists();
  } catch (error) {
    toast(error.message, "error", "Ação");
  }
}

async function loadAll() {
  try {
    const [characters, campaigns] = await Promise.all([
      request("/api/characters"),
      request("/api/campaigns"),
    ]);

    state.characters = characters;
    state.campaigns = campaigns;

    initAttributeControls();
    updateAttributeUI();
    updateCharacterPreview();
    renderCharacters();
    populateCharacterSelects();
    renderCampaignLists();
    renderAdventureSidebar();
    renderAdventureDetail();
  } catch (error) {
    toast(error.message, "error", "Carregamento");
  }
}

window.addEventListener("beforeunload", async () => {
  if (state.selectedCampaignId && state.token) {
    try {
      navigator.sendBeacon(
        `/api/campaigns/${state.selectedCampaignId}/leave`,
        "",
      );
    } catch {}
  }
});

refreshUIAfterAuth();
