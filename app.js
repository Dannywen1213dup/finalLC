import { buildStarterMessage, buildSystemPrompt } from "./prompt.js";

const STORAGE_KEY = "leetcode-socratic-coach-state";
const CHAT_API_URL = "https://api.deepseek.com/chat/completions";
const PROBLEM_INDEX_URL = "./leetcode-index.json";
const README_BASE_URL = "https://cdn.jsdelivr.net/gh/doocs/leetcode/solution";

const state = {
  apiKey: "",
  busyLabel: "",
  messages: [],
  problemMeta: null,
  problemQuery: "",
  problemStatement: "",
  sending: false,
};

let problemIndexPromise = null;

const elements = {
  closeSettingsButton: document.querySelector("#close-settings"),
  composerForm: document.querySelector("#composer-form"),
  keyInput: document.querySelector("#api-key"),
  messageList: document.querySelector("#message-list"),
  messageTemplate: document.querySelector("#message-template"),
  openSettingsButton: document.querySelector("#open-settings"),
  problemContent: document.querySelector("#problem-content"),
  problemMeta: document.querySelector("#problem-meta"),
  problemPill: document.querySelector("#problem-pill"),
  problemQuery: document.querySelector("#problem-query"),
  problemTitle: document.querySelector("#problem-title"),
  restartChatButton: document.querySelector("#restart-chat"),
  sendButton: document.querySelector("#send-button"),
  settingsForm: document.querySelector("#settings-form"),
  settingsOverlay: document.querySelector("#settings-overlay"),
  statusPill: document.querySelector("#status-pill"),
  toggleKeyButton: document.querySelector("#toggle-key"),
  userInput: document.querySelector("#user-input"),
};

function loadState() {
  const saved = localStorage.getItem(STORAGE_KEY);

  if (!saved) {
    return;
  }

  try {
    const parsed = JSON.parse(saved);
    state.apiKey = parsed.apiKey || "";
    state.busyLabel = "";
    state.messages = Array.isArray(parsed.messages) ? parsed.messages : [];
    state.problemMeta = parsed.problemMeta || null;
    state.problemQuery = parsed.problemQuery || "";
    state.problemStatement = parsed.problemStatement || "";
  } catch (error) {
    console.warn("Failed to parse saved state:", error);
  }
}

function persistState() {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      apiKey: state.apiKey,
      messages: state.messages,
      problemMeta: state.problemMeta,
      problemQuery: state.problemQuery,
      problemStatement: state.problemStatement,
    }),
  );
}

function hasApiKey() {
  return Boolean(state.apiKey.trim());
}

function hasResolvedProblem() {
  return Boolean(state.problemMeta?.id);
}

function hasConfiguration() {
  return hasApiKey() && hasResolvedProblem();
}

function getProblemLabel() {
  if (!state.problemMeta?.id) {
    return "未设置题目";
  }

  return `${state.problemMeta.id}. ${state.problemMeta.title}`;
}

function getDifficultyLabel(level) {
  if (level === 1) {
    return "Easy";
  }

  if (level === 2) {
    return "Medium";
  }

  if (level === 3) {
    return "Hard";
  }

  return "";
}

function syncFormValues() {
  elements.keyInput.value = state.apiKey;
  elements.problemQuery.value = state.problemQuery;
}

function clearFieldValidity() {
  elements.problemQuery.setCustomValidity("");
}

function openSettings() {
  syncFormValues();
  clearFieldValidity();
  elements.settingsOverlay.classList.remove("hidden");
  setTimeout(() => {
    if (!hasApiKey()) {
      elements.keyInput.focus();
      return;
    }

    elements.problemQuery.focus();
  }, 0);
}

function closeSettings() {
  if (!hasConfiguration()) {
    return;
  }

  elements.settingsOverlay.classList.add("hidden");
}

function setStatus(text, variant = "") {
  elements.statusPill.textContent = text;
  elements.statusPill.className = `status-pill${variant ? ` ${variant}` : ""}`;
}

function updateProblemPill() {
  elements.problemPill.textContent = getProblemLabel();
}

function updateProblemPanel() {
  if (!state.problemMeta?.id) {
    elements.problemMeta.textContent = "未加载";
    elements.problemTitle.textContent = "未设置题目";
    elements.problemContent.textContent =
      "填好 Access Key 和题号后，这里会单独显示完整题面，做题过程中可以随时回看。";
    return;
  }

  const difficultyLabel = getDifficultyLabel(state.problemMeta.difficulty);
  const metaParts = [difficultyLabel];

  if (state.problemMeta.paidOnly) {
    metaParts.push("会员题");
  }

  elements.problemMeta.textContent = metaParts.filter(Boolean).join(" · ") || "题面已加载";
  elements.problemTitle.textContent = `${state.problemMeta.id}. ${state.problemMeta.title}`;
  elements.problemContent.textContent =
    state.problemStatement ||
    "这道题的完整题面暂时没有拉到，但题号和标题已经识别成功。你可以继续做题，导师会先根据题号和标题确认题意。";
}

function setBusy(label) {
  state.sending = true;
  state.busyLabel = label;
  updateUiState();
}

function clearBusy() {
  state.sending = false;
  state.busyLabel = "";
  updateUiState();

  if (!elements.settingsOverlay.classList.contains("hidden") || !hasConfiguration()) {
    return;
  }

  elements.userInput.focus();
}

function updateUiState() {
  const ready = hasConfiguration();
  elements.sendButton.disabled = state.sending || !ready;
  elements.userInput.disabled = state.sending || !ready;
  elements.restartChatButton.disabled = state.sending || !ready;
  elements.closeSettingsButton.disabled = !ready || state.sending;

  if (state.sending) {
    setStatus(state.busyLabel || "处理中...", "busy");
    return;
  }

  setStatus(ready ? "已配置" : "待配置", ready ? "ready" : "");
}

function formatRole(role) {
  if (role === "assistant") {
    return "导师";
  }

  if (role === "user") {
    return "你";
  }

  return "系统";
}

function createMessageNode(message, extraClass = "") {
  const fragment = elements.messageTemplate.content.cloneNode(true);
  const article = fragment.querySelector(".message");
  const roleNode = fragment.querySelector(".message-role");
  const contentNode = fragment.querySelector(".message-content");

  article.classList.add(message.role);

  if (message.error) {
    article.classList.add("error");
  }

  if (extraClass) {
    article.classList.add(extraClass);
  }

  roleNode.textContent = formatRole(message.role);
  contentNode.textContent = message.content;
  return fragment;
}

function renderMessages() {
  elements.messageList.innerHTML = "";

  if (!hasConfiguration()) {
    elements.messageList.appendChild(
      createMessageNode({
        role: "assistant",
        content: "先填 Access Key，再输入题号、标题或 LeetCode 链接。保存后我会自己找题并开始带你做题。",
      }),
    );
    elements.messageList.scrollTop = elements.messageList.scrollHeight;
    return;
  }

  const visibleMessages = state.messages.filter((message) => !message.hiddenFromUi);

  if (visibleMessages.length === 0) {
    elements.messageList.appendChild(
      createMessageNode({
        role: "assistant",
        content: "题目已准备好。点击“重新开始”可以从第一问重新进入。",
      }),
    );
  } else {
    visibleMessages.forEach((message) => {
      elements.messageList.appendChild(createMessageNode(message));
    });
  }

  elements.messageList.scrollTop = elements.messageList.scrollHeight;
}

function appendTransientMessage(text, role = "assistant", extraClass = "") {
  const fragment = createMessageNode({ role, content: text }, extraClass);
  elements.messageList.appendChild(fragment);
  elements.messageList.scrollTop = elements.messageList.scrollHeight;
}

function decodeHtmlEntities(text) {
  const textarea = document.createElement("textarea");
  textarea.innerHTML = text;
  return textarea.value;
}

function normalizeMarkdownText(text) {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/```[\w-]*\n?/g, "")
    .replace(/```/g, "")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*_]{3,}\s*$/gm, "")
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .replace(/^(\s*)[-+*]\s+/gm, "$1")
    .replace(/^(\s*)\d+\.\s+/gm, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeAssistantText(text) {
  return normalizeMarkdownText(text)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractSection(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker);

  if (start === -1 || end === -1 || end <= start) {
    return "";
  }

  return source.slice(start + startMarker.length, end);
}

function normalizeProblemStatement(markdown) {
  const descriptionSection =
    extractSection(markdown, "<!-- description:start -->", "<!-- description:end -->") || markdown;

  const htmlLikeText = descriptionSection
    .replace(/<pre>/gi, "\n")
    .replace(/<\/pre>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li>/gi, "\n- ")
    .replace(/<\/li>/gi, "")
    .replace(/<p[^>]*>/gi, "")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<\/?(ul|ol)[^>]*>/gi, "\n")
    .replace(/<\/?(strong|em|code|sup|sub)[^>]*>/gi, "")
    .replace(/<a [^>]*>(.*?)<\/a>/gi, "$1")
    .replace(/<[^>]+>/g, "");

  return normalizeMarkdownText(decodeHtmlEntities(htmlLikeText)).trim();
}

function normalizeSearchText(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

async function loadProblemIndex() {
  if (!problemIndexPromise) {
    problemIndexPromise = fetch(PROBLEM_INDEX_URL).then(async (response) => {
      if (!response.ok) {
        throw new Error("本地题库索引加载失败。");
      }

      return response.json();
    });
  }

  return problemIndexPromise;
}

async function resolveProblemQuery(query) {
  const trimmedQuery = query.trim();

  if (!trimmedQuery) {
    throw new Error("请输入题号、标题或 LeetCode 链接。");
  }

  const problemIndex = await loadProblemIndex();

  const urlMatch = trimmedQuery.match(/leetcode\.com\/problems\/([^/?#]+)/i);
  if (urlMatch) {
    const slug = urlMatch[1].toLowerCase();
    const bySlug = problemIndex.find((item) => item.slug === slug);
    if (bySlug) {
      return bySlug;
    }
  }

  const numericMatch = trimmedQuery.match(/\b(\d{1,4})\b/);
  if (numericMatch) {
    const numericId = Number(numericMatch[1]);
    const byId = problemIndex.find((item) => item.id === numericId);
    if (byId) {
      return byId;
    }
  }

  const normalizedQuery = normalizeSearchText(trimmedQuery);
  const byTitle = problemIndex.find(
    (item) =>
      item.slug === trimmedQuery.toLowerCase() ||
      item.title.toLowerCase() === trimmedQuery.toLowerCase() ||
      normalizeSearchText(item.title) === normalizedQuery,
  );

  if (byTitle) {
    return byTitle;
  }

  throw new Error("没有找到这道题。你可以输入题号，比如 135，或者直接贴 LeetCode 链接。");
}

function buildReadmeUrl(problemMeta) {
  return `${README_BASE_URL}/${problemMeta.range}/${encodeURIComponent(problemMeta.folder)}/README_EN.md`;
}

async function fetchProblemStatement(problemMeta) {
  const response = await fetch(buildReadmeUrl(problemMeta));

  if (!response.ok) {
    throw new Error("题面抓取失败。");
  }

  const markdown = await response.text();
  const statement = normalizeProblemStatement(markdown);

  if (!statement) {
    throw new Error("题面解析失败。");
  }

  return statement;
}

function buildProblemContext() {
  if (!state.problemMeta?.id) {
    return state.problemQuery.trim();
  }

  const titleLine = `LeetCode ${state.problemMeta.id}. ${state.problemMeta.title}`;

  if (!state.problemStatement) {
    return [
      titleLine,
      "说明：当前没有成功拉到完整题面，请你先根据题号和标题确认题意，再开始用苏格拉底方式提问。",
    ].join("\n\n");
  }

  return [titleLine, state.problemStatement].join("\n\n");
}

function getApiMessages() {
  return [
    {
      role: "system",
      content: buildSystemPrompt(buildProblemContext()),
    },
    ...state.messages
      .filter((message) => !message.excludeFromContext)
      .map((message) => ({
        role: message.role,
        content: message.content,
      })),
  ];
}

async function parseResponse(response) {
  const rawText = await response.text();

  if (!rawText) {
    return null;
  }

  try {
    return JSON.parse(rawText);
  } catch (error) {
    return {
      message: rawText,
    };
  }
}

async function requestAssistantReply() {
  setBusy("思考中...");
  appendTransientMessage("导师正在整理下一步问题...", "assistant");

  try {
    const response = await fetch(CHAT_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${state.apiKey.trim()}`,
      },
      body: JSON.stringify({
        model: "deepseek-chat",
        messages: getApiMessages(),
        stream: false,
      }),
    });

    const payload = await parseResponse(response);

    if (!response.ok) {
      const message =
        payload?.error?.message ||
        payload?.message ||
        "DeepSeek 请求失败，请检查 Access Key 或额度。";
      throw new Error(message);
    }

    const reply = normalizeAssistantText(payload?.choices?.[0]?.message?.content?.trim() || "");

    if (!reply) {
      throw new Error("DeepSeek 没有返回可显示的内容。");
    }

    state.messages.push({
      role: "assistant",
      content: reply,
    });
    persistState();
    renderMessages();
  } catch (error) {
    state.messages.push({
      role: "assistant",
      content: `出错了：${error.message}`,
      error: true,
      excludeFromContext: true,
    });
    persistState();
    renderMessages();
  } finally {
    clearBusy();
  }
}

async function sendUserMessage(content) {
  if (!hasConfiguration()) {
    openSettings();
    return;
  }

  state.messages.push({
    role: "user",
    content,
  });
  persistState();
  renderMessages();
  await requestAssistantReply();
}

async function startProblemSession() {
  if (!hasConfiguration()) {
    return;
  }

  state.messages = [
    {
      role: "user",
      content: buildStarterMessage(buildProblemContext()),
      hiddenFromUi: true,
    },
  ];
  persistState();
  renderMessages();
  await requestAssistantReply();
}

async function resolveProblemAndStatement(problemQuery) {
  setBusy("正在查找题目...");
  const problemMeta = await resolveProblemQuery(problemQuery);

  let problemStatement = "";

  try {
    setBusy("正在拉取题面...");
    problemStatement = await fetchProblemStatement(problemMeta);
  } catch (error) {
    problemStatement = "";
  }

  clearBusy();
  return { problemMeta, problemStatement };
}

elements.settingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearFieldValidity();

  const nextApiKey = elements.keyInput.value.trim();
  const nextProblemQuery = elements.problemQuery.value.trim();

  if (!nextApiKey) {
    elements.keyInput.focus();
    return;
  }

  if (!nextProblemQuery) {
    elements.problemQuery.focus();
    return;
  }

  try {
    const { problemMeta, problemStatement } = await resolveProblemAndStatement(nextProblemQuery);
    const problemChanged = problemMeta.id !== state.problemMeta?.id;
    const firstSetup = !hasConfiguration();

    state.apiKey = nextApiKey;
    state.problemMeta = problemMeta;
    state.problemQuery = nextProblemQuery;
    state.problemStatement = problemStatement;
    persistState();
    updateProblemPill();
    updateProblemPanel();
    renderMessages();
    updateUiState();
    closeSettings();

    if (problemChanged || firstSetup || state.messages.length === 0) {
      await startProblemSession();
    } else {
      elements.userInput.focus();
    }
  } catch (error) {
    clearBusy();
    elements.problemQuery.setCustomValidity(error.message);
    elements.problemQuery.reportValidity();
    elements.problemQuery.focus();
  }
});

elements.openSettingsButton.addEventListener("click", () => {
  openSettings();
});

elements.closeSettingsButton.addEventListener("click", () => {
  closeSettings();
});

elements.restartChatButton.addEventListener("click", async () => {
  if (state.sending || !hasConfiguration()) {
    return;
  }

  await startProblemSession();
});

elements.toggleKeyButton.addEventListener("click", () => {
  const isHidden = elements.keyInput.type === "password";
  elements.keyInput.type = isHidden ? "text" : "password";
  elements.toggleKeyButton.textContent = isHidden ? "隐藏" : "显示";
});

elements.problemQuery.addEventListener("input", () => {
  clearFieldValidity();
});

elements.composerForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const content = elements.userInput.value.trim();

  if (!content || state.sending) {
    return;
  }

  elements.userInput.value = "";
  await sendUserMessage(content);
});

elements.userInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    elements.composerForm.requestSubmit();
  }
});

elements.settingsOverlay.addEventListener("click", (event) => {
  if (event.target === elements.settingsOverlay) {
    closeSettings();
  }
});

loadState();
syncFormValues();
updateProblemPill();
updateProblemPanel();
renderMessages();
updateUiState();

if (hasConfiguration()) {
  closeSettings();
  if (state.messages.length === 0) {
    void startProblemSession();
  }
} else {
  openSettings();
}
