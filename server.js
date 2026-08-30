const fs = require("fs");
const path = require("path");
const http = require("http");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Server } = require("socket.io");
require("dotenv").config();

let OpenAI = null;
try {
  OpenAI = require("openai");
} catch (error) {}

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "troque_essa_chave";
const APP_BASE_URL = process.env.APP_BASE_URL || `http://localhost:${PORT}`;
const TEXT_MODEL = process.env.OPENAI_TEXT_MODEL || "gpt-4.1-mini";
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "gpt-image-1";

const openai =
  OpenAI && process.env.OPENAI_API_KEY
    ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
    : null;

const DB_PATH = path.join(__dirname, "db.json");
const PUBLIC_PATH = path.join(__dirname, "public");
const GENERATED_PATH = path.join(PUBLIC_PATH, "generated");

if (!fs.existsSync(GENERATED_PATH)) {
  fs.mkdirSync(GENERATED_PATH, { recursive: true });
}

function ensureDB() {
  if (!fs.existsSync(DB_PATH)) {
    const initial = {
      users: [],
      characters: [],
      campaigns: [],
    };
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), "utf-8");
  }
}

function readDB() {
  ensureDB();
  return JSON.parse(fs.readFileSync(DB_PATH, "utf-8"));
}

function writeDB(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), "utf-8");
}

function uid(prefix = "id") {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function slugify(value = "") {
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function safeUser(user) {
  return {
    id: user.id,
    displayName: user.displayName,
    email: user.email,
    createdAt: user.createdAt,
  };
}

function signToken(user) {
  return jwt.sign(
    { userId: user.id, email: user.email, displayName: user.displayName },
    JWT_SECRET,
    { expiresIn: "7d" },
  );
}

function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: "Token ausente." });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const db = readDB();
    const user = db.users.find((item) => item.id === decoded.userId);
    if (!user) return res.status(401).json({ error: "Usuário inválido." });
    req.user = user;
    req.db = db;
    next();
  } catch (error) {
    return res.status(401).json({ error: "Token inválido." });
  }
}

function emitCampaignUpdate(campaign) {
  io.to(`campaign:${campaign.id}`).emit("campaign_updated", campaign);
}

function chapterCountByDuration(duration) {
  return (
    {
      curta: 2,
      media: 4,
      longa: 6,
      epica: 10,
    }[duration] || 4
  );
}

function parseInviteIdentifiers(raw = "") {
  return String(raw)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => slugify(item));
}

function participantSummary(participant) {
  const c = participant.characterSnapshot || {};
  return `${participant.displayName} usando ${c.name || "personagem"} (${c.className || "classe desconhecida"})`;
}

function buildCharacterStats(character) {
  return {
    level: character.level || 1,
    hp: character.hp,
    maxHp: character.maxHp,
    mana: character.mana,
    maxMana: character.maxMana,
    attributes: character.attributes,
    appearance: character.appearance,
    story: character.story,
    summary: `${character.name} é um(a) ${character.race} ${character.className}.`,
  };
}

function fallbackThemeImage(theme) {
  const map = {
    medieval:
      "https://images.unsplash.com/photo-1533154683836-84ea7a0bc310?auto=format&fit=crop&w=1400&q=86",
    gotica:
      "https://images.unsplash.com/photo-1520637836862-4d197d17c93a?auto=format&fit=crop&w=1400&q=86",
    futurista:
      "https://images.unsplash.com/photo-1519608487953-e999c86e7455?auto=format&fit=crop&w=1400&q=86",
    terror:
      "https://images.unsplash.com/photo-1509248961158-e54f6934749c?auto=format&fit=crop&w=1400&q=86",
    apocalipse:
      "https://images.unsplash.com/photo-1534269222346-5a896154c41d?auto=format&fit=crop&w=1400&q=86",
    espacial:
      "https://images.unsplash.com/photo-1446776811953-b23d57bd21aa?auto=format&fit=crop&w=1400&q=86",
    piratas:
      "https://images.unsplash.com/photo-1530053969600-caed2596d242?auto=format&fit=crop&w=1400&q=86",
    investigacao:
      "https://images.unsplash.com/photo-1481018085669-2bc6e4f00eed?auto=format&fit=crop&w=1400&q=86",
  };
  return map[theme] || map.medieval;
}

function getThemeSeed(theme) {
  const seeds = {
    medieval: {
      introTitle: "Portões de Pedra",
      location: "Estrada do Norte",
      locations: [
        "Ponte das Cinzas",
        "Cripta Real",
        "Fortaleza de Vhalor",
        "Salão do Dragão",
      ],
      choices: [
        "Investigar o local",
        "Conversar antes de agir",
        "Avançar com cautela",
        "Tentar uma abordagem ousada",
      ],
    },
    gotica: {
      introTitle: "Sinos de Noctem",
      location: "Vila de Noctem",
      locations: [
        "Igreja Vazia",
        "Cemitério dos Sem-Nome",
        "Mansão Valcroft",
        "Cripta do Véu",
      ],
      choices: [
        "Entrar no edifício",
        "Investigar os arredores",
        "Fazer perguntas",
        "Seguir o pressentimento",
      ],
    },
    futurista: {
      introTitle: "Eco no Neon",
      location: "Distrito Neon-7",
      locations: [
        "Metrô Fantasma",
        "Torre Helix",
        "Mercado Subterrâneo",
        "Núcleo de Rede",
      ],
      choices: [
        "Hackear o sistema",
        "Explorar pessoalmente",
        "Negociar com um contato",
        "Criar uma distração",
      ],
    },
    terror: {
      introTitle: "A Estrada Não Termina",
      location: "Estrada 13",
      locations: [
        "Posto Desativado",
        "Floresta sem Céu",
        "Torre 217",
        "Casa da Curva",
      ],
      choices: [
        "Entrar no lugar",
        "Recuar em silêncio",
        "Examinar pistas",
        "Chamar pelo nome ouvido",
      ],
    },
    apocalipse: {
      introTitle: "Cinzas na Linha do Horizonte",
      location: "Zona Morta",
      locations: [
        "Cidade Afundada",
        "Bunker Aurora",
        "Reservatório Fantasma",
        "Silo de Energia",
      ],
      choices: [
        "Buscar suprimentos",
        "Seguir o sinal",
        "Entrar na estrutura",
        "Esperar o momento certo",
      ],
    },
    espacial: {
      introTitle: "Sinal Antigo",
      location: "Órbita de Kaelos",
      locations: [
        "Laboratório Érebo",
        "Fenda de Kaelos",
        "Nave Perdida",
        "Arco Estelar",
      ],
      choices: [
        "Atracar na nave",
        "Escanear primeiro",
        "Desviar da área",
        "Tentar contato",
      ],
    },
    piratas: {
      introTitle: "Mapa de Sal Negro",
      location: "Porto de Sal Negro",
      locations: [
        "Mar dos Dentes",
        "Ilha Sem Sol",
        "Templo das Marés",
        "Baía Quebrada",
      ],
      choices: [
        "Negociar com o contato",
        "Subir a bordo agora",
        "Espionar a tripulação rival",
        "Partir sem chamar atenção",
      ],
    },
    investigacao: {
      introTitle: "Quarto 307",
      location: "Hotel Bellamy",
      locations: [
        "Arquivo Municipal",
        "Estação Abandonada",
        "Sala de Evidências",
        "Cobertura do Hotel",
      ],
      choices: [
        "Analisar as pistas",
        "Interrogar alguém",
        "Seguir uma trilha suspeita",
        "Reconstituir a cena",
      ],
    },
  };
  return seeds[theme] || seeds.medieval;
}

function buildParticipantContext(campaign) {
  return campaign.participants
    .map((item) => {
      const c = item.characterSnapshot || {};
      return [
        `Jogador/conta: ${item.displayName} <${item.email}>`,
        `Personagem: ${c.name || "sem nome"}`,
        `Raça/classe: ${c.race || "-"} / ${c.className || "-"}`,
        `História: ${c.story || "sem história"}`,
        `Aparência: ${c.appearance || "sem descrição visual"}`,
        `Atributos: força ${c.attributes?.strength ?? 0}, agilidade ${c.attributes?.agility ?? 0}, inteligência ${c.attributes?.intelligence ?? 0}, percepção ${c.attributes?.perception ?? 0}, carisma ${c.attributes?.charisma ?? 0}, vigor ${c.attributes?.vigor ?? 0}`,
      ].join("\n");
    })
    .join("\n\n");
}

function createInitialScene(campaign) {
  const seed = getThemeSeed(campaign.theme);
  const participants = campaign.participants
    .map((item) => item.characterSnapshot?.name || item.displayName)
    .join(", ");
  return {
    title: seed.introTitle,
    location: seed.location,
    narration:
      `A campanha "${campaign.name}" começa com ${participants}. ` +
      `O mestre automático leva o grupo até ${seed.location}. ` +
      `Os eventos são influenciados pelas histórias e aparências dos personagens, e algo importante parece prestes a acontecer.`,
    choices: seed.choices.slice(0, 4),
    sceneImageUrl: fallbackThemeImage(campaign.theme),
    sceneImagePrompt: `Cena ${campaign.theme} em estilo ${campaign.imageStyle}. Personagens presentes: ${campaign.participants.map((p) => p.characterSnapshot?.appearance || p.displayName).join("; ")}.`,
  };
}

function randomRoll(sides = 20) {
  return Math.floor(Math.random() * sides) + 1;
}

function fallbackActionResolution(campaign, actorName, action) {
  const roll = randomRoll(20);
  let quality = "mediano";
  let consequence = "A situação muda e revela uma nova pista.";
  if (roll >= 18) {
    quality = "crítico";
    consequence =
      "O resultado supera todas as expectativas e empurra a história para frente com força.";
  } else if (roll >= 14) {
    quality = "ótimo";
    consequence = "A ação dá muito certo e cria uma vantagem para o grupo.";
  } else if (roll <= 5) {
    quality = "ruim";
    consequence = "A ação falha e cria um obstáculo imediato.";
  }

  return {
    resultNarration: `${actorName} tenta: "${action}". Teste D20: ${roll}. Resultado ${quality}. ${consequence}`,
    storySummary: `${actorName} realizou a ação "${action}" com resultado ${quality}.`,
  };
}

function fallbackNextScene(campaign) {
  const seed = getThemeSeed(campaign.theme);
  const nextIndex = Math.min(campaign.chapter, seed.locations.length - 1);
  const nextLocation = seed.locations[nextIndex];
  const chapterAdvance = campaign.chapter < campaign.totalChapters ? 1 : 0;

  return {
    chapterAdvance,
    title: `Capítulo ${campaign.chapter + chapterAdvance}`,
    location: nextLocation,
    narration: `Após o ocorrido, o grupo avança para ${nextLocation}. O passado dos personagens pesa sobre as decisões, e o mestre destaca detalhes pessoais conforme a história segue.`,
    choices: seed.choices.slice(0, 4).map((item, index) => {
      const variants = [
        item,
        "Tentar algo mais ousado",
        "Analisar como a história pessoal de alguém se conecta à cena",
        "Criar um plano em grupo",
      ];
      return variants[index] || item;
    }),
    storySummary: `O grupo avança para ${nextLocation}.`,
    imagePrompt: `Ilustração ${campaign.imageStyle} para campanha ${campaign.theme}, mostrando ${nextLocation} com os personagens: ${campaign.participants.map((p) => p.characterSnapshot?.appearance || p.displayName).join("; ")}`,
  };
}

async function askAIForJSON(systemPrompt, userPrompt) {
  if (!openai) return null;

  try {
    const response = await openai.chat.completions.create({
      model: TEXT_MODEL,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    });

    const content = response.choices?.[0]?.message?.content || "{}";
    return JSON.parse(content);
  } catch (error) {
    console.error("Falha ao consultar IA:", error.message);
    return null;
  }
}

async function aiGenerateInitialScene(campaign) {
  const system = [
    "Você é um mestre de RPG narrativo.",
    "Responda apenas em JSON.",
    "Campos obrigatórios: title, location, narration, choices, storySummary, imagePrompt.",
    "choices deve ter 4 opções curtas.",
    "Use a história e aparência dos personagens para personalizar a cena.",
  ].join(" ");

  const user = [
    `Campanha: ${campaign.name}`,
    `Tema: ${campaign.theme}`,
    `Dificuldade: ${campaign.difficulty}`,
    `Duração: ${campaign.duration}`,
    `Estilo visual da imagem: ${campaign.imageStyle}`,
    `Descrição da campanha: ${campaign.description || "sem descrição"}`,
    `Participantes:\n${buildParticipantContext(campaign)}`,
  ].join("\n\n");

  return await askAIForJSON(system, user);
}

async function aiResolveAction(campaign, actorName, action) {
  const system = [
    "Você é um mestre de RPG.",
    "Responda apenas em JSON.",
    "Campos obrigatórios: resultNarration, storySummary.",
    "Resolva a ação com consequência narrativa. Não crie novas escolhas ainda.",
    "Considere a história e aparência dos personagens.",
  ].join(" ");

  const user = [
    `Campanha: ${campaign.name}`,
    `Resumo atual: ${campaign.summary || "Início da campanha."}`,
    `Cena atual: ${campaign.currentScene?.title || ""} em ${campaign.currentScene?.location || ""}`,
    `Narrativa atual: ${campaign.currentScene?.narration || ""}`,
    `Participantes:\n${buildParticipantContext(campaign)}`,
    `Ator da ação: ${actorName}`,
    `Ação escolhida: ${action}`,
  ].join("\n\n");

  return await askAIForJSON(system, user);
}

async function aiGenerateNextScene(campaign) {
  const system = [
    "Você é um mestre de RPG.",
    "Responda apenas em JSON.",
    "Campos obrigatórios: title, location, narration, choices, storySummary, imagePrompt, chapterAdvance.",
    "choices deve ter 4 opções curtas.",
    "Considere os acontecimentos recentes, a aparência e história dos personagens.",
  ].join(" ");

  const recentLog = (campaign.log || [])
    .slice(-5)
    .map((item) => `${item.type}: ${item.text}`)
    .join("\n");

  const user = [
    `Campanha: ${campaign.name}`,
    `Tema: ${campaign.theme}`,
    `Resumo atual: ${campaign.summary || "Início da campanha."}`,
    `Estilo da imagem: ${campaign.imageStyle}`,
    `Capítulo atual: ${campaign.chapter}/${campaign.totalChapters}`,
    `Participantes:\n${buildParticipantContext(campaign)}`,
    `Acontecimentos recentes:\n${recentLog}`,
  ].join("\n\n");

  return await askAIForJSON(system, user);
}

async function generateOrFallbackInitialScene(campaign) {
  const ai = await aiGenerateInitialScene(campaign);
  if (ai && Array.isArray(ai.choices) && ai.choices.length >= 2) {
    return {
      title: ai.title || "Início da aventura",
      location: ai.location || "Local desconhecido",
      narration: ai.narration || "A aventura começa.",
      choices: ai.choices.slice(0, 4),
      sceneImagePrompt: ai.imagePrompt || "",
      sceneImageUrl: fallbackThemeImage(campaign.theme),
      storySummary: ai.storySummary || "A campanha começou.",
    };
  }

  const fallback = createInitialScene(campaign);
  return {
    ...fallback,
    storySummary: `A campanha começou em ${fallback.location}.`,
  };
}

async function generateOrFallbackAction(campaign, actorName, action) {
  const ai = await aiResolveAction(campaign, actorName, action);
  if (ai?.resultNarration) {
    return {
      resultNarration: ai.resultNarration,
      storySummary:
        ai.storySummary || `${actorName} realizou uma ação importante.`,
    };
  }
  return fallbackActionResolution(campaign, actorName, action);
}

async function generateOrFallbackNextScene(campaign) {
  const ai = await aiGenerateNextScene(campaign);
  if (ai && Array.isArray(ai.choices) && ai.choices.length >= 2) {
    return {
      title: ai.title || "Novo capítulo",
      location: ai.location || "Local desconhecido",
      narration: ai.narration || "A história continua.",
      choices: ai.choices.slice(0, 4),
      storySummary: ai.storySummary || "A história avançou.",
      imagePrompt: ai.imagePrompt || "",
      chapterAdvance: Number(ai.chapterAdvance || 1),
    };
  }
  return fallbackNextScene(campaign);
}

async function generateSceneImage(campaign) {
  const prompt =
    campaign.currentScene?.sceneImagePrompt ||
    campaign.currentScene?.imagePrompt ||
    `Cena ${campaign.theme} em estilo ${campaign.imageStyle} com personagens: ${campaign.participants.map((p) => p.characterSnapshot?.appearance || p.displayName).join("; ")}`;

  if (!openai) {
    return {
      imageUrl: fallbackThemeImage(campaign.theme),
      imagePrompt: prompt,
    };
  }

  try {
    const response = await openai.images.generate({
      model: IMAGE_MODEL,
      prompt,
      size: "1536x1024",
    });

    const item = response.data?.[0];
    if (item?.b64_json) {
      const fileName = `scene_${campaign.id}_${Date.now()}.png`;
      const filePath = path.join(GENERATED_PATH, fileName);
      fs.writeFileSync(filePath, Buffer.from(item.b64_json, "base64"));
      return {
        imageUrl: `/generated/${fileName}`,
        imagePrompt: prompt,
      };
    }

    if (item?.url) {
      return {
        imageUrl: item.url,
        imagePrompt: prompt,
      };
    }
  } catch (error) {
    console.error("Falha ao gerar imagem IA:", error.message);
  }

  return {
    imageUrl: fallbackThemeImage(campaign.theme),
    imagePrompt: prompt,
  };
}

function sanitizeCampaignForClient(campaign) {
  return campaign;
}

function isInvitedOrHost(user, campaign) {
  if (campaign.hostUserId === user.id) return true;
  const identifiers = campaign.invitedUsers || [];
  const checks = [slugify(user.email), slugify(user.displayName)];
  return checks.some((item) => identifiers.includes(item));
}

function currentParticipant(campaign, userId) {
  return (campaign.participants || []).find((item) => item.userId === userId);
}

app.use(express.json({ limit: "15mb" }));
app.use(express.static(PUBLIC_PATH));

app.post("/api/register", async (req, res) => {
  const db = readDB();
  const { displayName = "", email = "", password = "" } = req.body || {};

  if (!displayName.trim() || !email.trim() || !password.trim()) {
    return res.status(400).json({ error: "Preencha nome, e-mail e senha." });
  }

  const emailLower = email.trim().toLowerCase();
  if (db.users.some((user) => user.email === emailLower)) {
    return res.status(409).json({ error: "Esse e-mail já está cadastrado." });
  }

  const hash = await bcrypt.hash(password, 10);
  const user = {
    id: uid("user"),
    displayName: displayName.trim(),
    email: emailLower,
    passwordHash: hash,
    createdAt: new Date().toISOString(),
  };

  db.users.push(user);
  writeDB(db);

  const token = signToken(user);
  return res.json({ token, user: safeUser(user) });
});

app.post("/api/login", async (req, res) => {
  const db = readDB();
  const { email = "", password = "" } = req.body || {};
  const user = db.users.find(
    (item) => item.email === email.trim().toLowerCase(),
  );

  if (!user) {
    return res.status(401).json({ error: "Usuário não encontrado." });
  }

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    return res.status(401).json({ error: "Senha incorreta." });
  }

  const token = signToken(user);
  return res.json({ token, user: safeUser(user) });
});

app.get("/api/me", auth, (req, res) => {
  return res.json({ user: safeUser(req.user) });
});

app.get("/api/characters", auth, (req, res) => {
  const items = req.db.characters.filter((item) => item.userId === req.user.id);
  res.json(items);
});

app.post("/api/characters", auth, (req, res) => {
  const {
    name = "",
    race = "",
    className = "",
    origin = "",
    story = "",
    appearance = "",
    attributes = {},
  } = req.body || {};

  if (!name.trim()) {
    return res.status(400).json({ error: "Dê um nome ao personagem." });
  }

  const attr = {
    strength: Number(attributes.strength || 8),
    agility: Number(attributes.agility || 8),
    intelligence: Number(attributes.intelligence || 8),
    perception: Number(attributes.perception || 8),
    charisma: Number(attributes.charisma || 8),
    vigor: Number(attributes.vigor || 8),
  };

  const character = {
    id: uid("char"),
    userId: req.user.id,
    name: name.trim(),
    race: race.trim(),
    className: className.trim(),
    origin: origin.trim(),
    story: story.trim(),
    appearance: appearance.trim(),
    attributes: attr,
    level: 1,
    maxHp: 60 + attr.vigor * 5,
    hp: 60 + attr.vigor * 5,
    maxMana: 20 + attr.intelligence * 4,
    mana: 20 + attr.intelligence * 4,
    createdAt: new Date().toISOString(),
  };

  req.db.characters.push(character);
  writeDB(req.db);
  res.json(character);
});

app.get("/api/campaigns", auth, (req, res) => {
  const items = req.db.campaigns.filter((campaign) => {
    if (campaign.hostUserId === req.user.id) return true;
    if (
      (campaign.participants || []).some((item) => item.userId === req.user.id)
    )
      return true;
    return isInvitedOrHost(req.user, campaign);
  });
  res.json(items.map(sanitizeCampaignForClient));
});

app.get("/api/campaigns/:id", auth, (req, res) => {
  const campaign = req.db.campaigns.find((item) => item.id === req.params.id);
  if (!campaign)
    return res.status(404).json({ error: "Campanha não encontrada." });
  if (
    !isInvitedOrHost(req.user, campaign) &&
    !currentParticipant(campaign, req.user.id)
  ) {
    return res
      .status(403)
      .json({ error: "Você não tem acesso a essa campanha." });
  }
  res.json(sanitizeCampaignForClient(campaign));
});

app.post("/api/campaigns", auth, async (req, res) => {
  const {
    name = "",
    description = "",
    theme = "medieval",
    imageStyle = "realista",
    duration = "media",
    difficulty = "Normal",
    playersNeeded = 1,
    invitedUsers = "",
    hostCharacterId = "",
  } = req.body || {};

  const count = Number(playersNeeded || 1);
  const inviteList = parseInviteIdentifiers(invitedUsers);

  if (!name.trim()) {
    return res.status(400).json({ error: "Dê um nome à campanha." });
  }

  if (count < 1) {
    return res.status(400).json({ error: "Número de jogadores inválido." });
  }

  if (count > 1 && inviteList.length !== count - 1) {
    return res.status(400).json({
      error: `Para ${count} jogadores, informe exatamente ${count - 1} convite(s) (nome ou e-mail separados por vírgula).`,
    });
  }

  const hostCharacter = req.db.characters.find(
    (item) => item.id === hostCharacterId && item.userId === req.user.id,
  );

  if (!hostCharacter) {
    return res
      .status(400)
      .json({ error: "Escolha um personagem seu para liderar a campanha." });
  }

  const campaign = {
    id: uid("camp"),
    hostUserId: req.user.id,
    hostDisplayName: req.user.displayName,
    name: name.trim(),
    description: description.trim(),
    theme,
    imageStyle,
    duration,
    difficulty,
    playersNeeded: count,
    invitedUsers: inviteList,
    inviteCode: Math.random().toString(36).slice(2, 8).toUpperCase(),
    inviteLink: `${APP_BASE_URL}/?invite=${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    participants: [
      {
        userId: req.user.id,
        displayName: req.user.displayName,
        email: req.user.email,
        characterId: hostCharacter.id,
        ready: count === 1,
        characterSnapshot: hostCharacter,
      },
    ],
    started: false,
    chapter: 1,
    totalChapters: chapterCountByDuration(duration),
    summary: "A campanha foi criada e aguarda o início.",
    currentScene: await generateOrFallbackInitialScene({
      name: name.trim(),
      theme,
      imageStyle,
      duration,
      difficulty,
      description: description.trim(),
      participants: [
        {
          userId: req.user.id,
          displayName: req.user.displayName,
          email: req.user.email,
          characterSnapshot: hostCharacter,
        },
      ],
    }),
    awaitingContinue: false,
    lastActionResult: "",
    log: [
      {
        at: new Date().toISOString(),
        type: "system",
        text: `Campanha criada por ${req.user.displayName}.`,
      },
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  campaign.currentScene.sceneImageUrl = fallbackThemeImage(campaign.theme);

  req.db.campaigns.push(campaign);
  writeDB(req.db);
  res.json(campaign);
});

app.post("/api/campaigns/:id/join", auth, (req, res) => {
  const campaign = req.db.campaigns.find((item) => item.id === req.params.id);
  if (!campaign)
    return res.status(404).json({ error: "Campanha não encontrada." });

  if (!isInvitedOrHost(req.user, campaign)) {
    return res
      .status(403)
      .json({ error: "Sua conta não está convidada para esta campanha." });
  }

  if (campaign.participants.some((item) => item.userId === req.user.id)) {
    return res.json(campaign);
  }

  if (campaign.participants.length >= campaign.playersNeeded) {
    return res
      .status(400)
      .json({
        error: "A campanha já está com todos os jogadores necessários.",
      });
  }

  const { characterId = "" } = req.body || {};
  const character = req.db.characters.find(
    (item) => item.id === characterId && item.userId === req.user.id,
  );

  if (!character) {
    return res
      .status(400)
      .json({ error: "Escolha um personagem seu para entrar na campanha." });
  }

  campaign.participants.push({
    userId: req.user.id,
    displayName: req.user.displayName,
    email: req.user.email,
    characterId: character.id,
    ready: false,
    characterSnapshot: character,
  });

  campaign.log.push({
    at: new Date().toISOString(),
    type: "system",
    text: `${req.user.displayName} entrou no lobby da campanha.`,
  });
  campaign.updatedAt = new Date().toISOString();

  writeDB(req.db);
  emitCampaignUpdate(campaign);
  res.json(campaign);
});

app.post("/api/campaigns/:id/ready", auth, (req, res) => {
  const campaign = req.db.campaigns.find((item) => item.id === req.params.id);
  if (!campaign)
    return res.status(404).json({ error: "Campanha não encontrada." });

  const participant = currentParticipant(campaign, req.user.id);
  if (!participant) {
    return res
      .status(403)
      .json({ error: "Você não faz parte desta campanha." });
  }

  participant.ready = !participant.ready;
  campaign.log.push({
    at: new Date().toISOString(),
    type: "system",
    text: `${req.user.displayName} ${participant.ready ? "ficou pronto(a)" : "cancelou o pronto"}.`,
  });
  campaign.updatedAt = new Date().toISOString();

  writeDB(req.db);
  emitCampaignUpdate(campaign);
  res.json(campaign);
});

app.post("/api/campaigns/:id/start", auth, async (req, res) => {
  const campaign = req.db.campaigns.find((item) => item.id === req.params.id);
  if (!campaign)
    return res.status(404).json({ error: "Campanha não encontrada." });

  if (campaign.hostUserId !== req.user.id) {
    return res
      .status(403)
      .json({ error: "Só o anfitrião pode iniciar a campanha." });
  }

  if (campaign.participants.length !== campaign.playersNeeded) {
    return res.status(400).json({
      error: "Ainda faltam jogadores convidados para a campanha começar.",
    });
  }

  const allReady = campaign.participants.every((item) => item.ready);
  if (!allReady) {
    return res
      .status(400)
      .json({ error: "Todos os jogadores precisam estar prontos." });
  }

  campaign.started = true;
  campaign.summary =
    campaign.currentScene.storySummary || "A campanha começou.";
  campaign.log.push({
    at: new Date().toISOString(),
    type: "system",
    text: "A campanha foi iniciada.",
  });

  const imageResult = await generateSceneImage(campaign);
  campaign.currentScene.sceneImageUrl = imageResult.imageUrl;
  campaign.currentScene.sceneImagePrompt = imageResult.imagePrompt;

  campaign.updatedAt = new Date().toISOString();
  writeDB(req.db);
  emitCampaignUpdate(campaign);
  res.json(campaign);
});

app.post("/api/campaigns/:id/action", auth, async (req, res) => {
  const campaign = req.db.campaigns.find((item) => item.id === req.params.id);
  if (!campaign)
    return res.status(404).json({ error: "Campanha não encontrada." });

  const participant = currentParticipant(campaign, req.user.id);
  if (!participant)
    return res.status(403).json({ error: "Você não está nessa campanha." });
  if (!campaign.started)
    return res.status(400).json({ error: "A campanha ainda não começou." });
  if (campaign.awaitingContinue) {
    return res
      .status(400)
      .json({ error: "Clique em prosseguir antes de fazer uma nova ação." });
  }

  const { action = "" } = req.body || {};
  if (!action.trim()) {
    return res.status(400).json({ error: "Descreva uma ação." });
  }

  const actorName =
    participant.characterSnapshot?.name || participant.displayName;
  const result = await generateOrFallbackAction(
    campaign,
    actorName,
    action.trim(),
  );

  campaign.lastActionResult = result.resultNarration;
  campaign.awaitingContinue = true;
  campaign.summary = `${campaign.summary} ${result.storySummary}`.trim();
  campaign.log.push({
    at: new Date().toISOString(),
    type: "action",
    text: `${actorName}: ${action.trim()}`,
  });
  campaign.log.push({
    at: new Date().toISOString(),
    type: "result",
    text: result.resultNarration,
  });
  campaign.updatedAt = new Date().toISOString();

  writeDB(req.db);
  emitCampaignUpdate(campaign);
  res.json(campaign);
});

app.post("/api/campaigns/:id/continue", auth, async (req, res) => {
  const campaign = req.db.campaigns.find((item) => item.id === req.params.id);
  if (!campaign)
    return res.status(404).json({ error: "Campanha não encontrada." });

  const participant = currentParticipant(campaign, req.user.id);
  if (!participant)
    return res.status(403).json({ error: "Você não está nessa campanha." });
  if (!campaign.started)
    return res.status(400).json({ error: "A campanha ainda não começou." });
  if (!campaign.awaitingContinue) {
    return res
      .status(400)
      .json({ error: "Não há resultado pendente para prosseguir." });
  }

  const nextScene = await generateOrFallbackNextScene(campaign);
  campaign.chapter = Math.min(
    campaign.totalChapters,
    campaign.chapter + Math.max(0, Number(nextScene.chapterAdvance || 1)),
  );
  campaign.currentScene = {
    title: nextScene.title,
    location: nextScene.location,
    narration: nextScene.narration,
    choices: nextScene.choices.slice(0, 4),
    sceneImagePrompt: nextScene.imagePrompt || "",
    sceneImageUrl: fallbackThemeImage(campaign.theme),
  };
  campaign.awaitingContinue = false;
  campaign.lastActionResult = "";
  campaign.summary =
    `${campaign.summary} ${nextScene.storySummary || ""}`.trim();

  const imageResult = await generateSceneImage(campaign);
  campaign.currentScene.sceneImageUrl = imageResult.imageUrl;
  campaign.currentScene.sceneImagePrompt = imageResult.imagePrompt;

  campaign.log.push({
    at: new Date().toISOString(),
    type: "system",
    text: `A história avançou para ${campaign.currentScene.location}.`,
  });
  campaign.updatedAt = new Date().toISOString();

  writeDB(req.db);
  emitCampaignUpdate(campaign);
  res.json(campaign);
});

app.post("/api/campaigns/:id/generate-image", auth, async (req, res) => {
  const campaign = req.db.campaigns.find((item) => item.id === req.params.id);
  if (!campaign)
    return res.status(404).json({ error: "Campanha não encontrada." });

  if (
    !currentParticipant(campaign, req.user.id) &&
    !isInvitedOrHost(req.user, campaign)
  ) {
    return res.status(403).json({ error: "Sem acesso à campanha." });
  }

  const imageResult = await generateSceneImage(campaign);
  campaign.currentScene.sceneImageUrl = imageResult.imageUrl;
  campaign.currentScene.sceneImagePrompt = imageResult.imagePrompt;
  campaign.updatedAt = new Date().toISOString();

  writeDB(req.db);
  emitCampaignUpdate(campaign);
  res.json(campaign);
});

app.post("/api/campaigns/:id/leave", auth, (req, res) => {
  const campaign = req.db.campaigns.find((item) => item.id === req.params.id);
  if (!campaign)
    return res.status(404).json({ error: "Campanha não encontrada." });

  if (campaign.hostUserId === req.user.id) {
    campaign.log.push({
      at: new Date().toISOString(),
      type: "system",
      text: "O anfitrião saiu da tela da campanha. O progresso foi salvo automaticamente.",
    });
    campaign.updatedAt = new Date().toISOString();
    writeDB(req.db);
    emitCampaignUpdate(campaign);
    return res.json(campaign);
  }

  const before = campaign.participants.length;
  campaign.participants = campaign.participants.filter(
    (item) => item.userId !== req.user.id,
  );

  if (campaign.participants.length !== before) {
    campaign.log.push({
      at: new Date().toISOString(),
      type: "system",
      text: `${req.user.displayName} saiu da campanha. O progresso foi salvo automaticamente.`,
    });
    campaign.updatedAt = new Date().toISOString();
    writeDB(req.db);
    emitCampaignUpdate(campaign);
  }

  res.json(campaign);
});

io.on("connection", (socket) => {
  socket.on("join_campaign_room", (campaignId) => {
    socket.join(`campaign:${campaignId}`);
  });

  socket.on("leave_campaign_room", (campaignId) => {
    socket.leave(`campaign:${campaignId}`);
  });
});

app.get("*", (req, res) => {
  res.sendFile(path.join(PUBLIC_PATH, "index.html"));
});

server.listen(PORT, () => {
  ensureDB();
  console.log(`Servidor em http://localhost:${PORT}`);
  if (!openai) {
    console.log("IA externa não configurada. O sistema usará fallback local.");
  }
});
