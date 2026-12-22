const boardElement = document.querySelector("#chess-board");
const statusTitle = document.querySelector("#status-title");
const statusCopy = document.querySelector("#status-copy");
const turnIndicator = document.querySelector("#turn-indicator");
const moveList = document.querySelector("#move-list");
const moveCount = document.querySelector("#move-count");
const promotionDialog = document.querySelector("#promotion-dialog");
const themeSelect = document.querySelector("#board-theme");
const appearanceDialog = document.querySelector("#appearance-dialog");
const boardThemes = new Set(["green", "blue", "wood"]);
const difficultyProfiles = {
  easy: { skill: 0, depth: 6, label: "Начинающий" },
  casual: { skill: 5, depth: 8, label: "Любитель" },
  club: { skill: 12, depth: 10, label: "Клубный" },
  strong: { skill: 20, depth: 12, label: "Сильный" },
};

let game = null;
let selectedSquare = null;
let moveHistory = [];
let mode = "game";
let opponentMode = localStorage.getItem("chess-opponent-mode") === "bot" ? "bot" : "local";
let humanColor = localStorage.getItem("chess-human-color") === "black" ? "black" : "white";
let botDifficulty = Object.hasOwn(difficultyProfiles, localStorage.getItem("chess-bot-difficulty"))
  ? localStorage.getItem("chess-bot-difficulty")
  : "casual";
let puzzleSolved = false;
let isSubmittingMove = false;
let isBotThinking = false;
let requestError = null;
let engineError = null;
let pendingPromotionMoves = [];
let engineWorker = null;
let engineInitialization = null;
let engineInitializationResolve = null;
let engineInitializationReject = null;
let engineFailure = null;
let engineReadyWaiters = [];
let engineSearch = null;

function parseFen(fen) {
  const rows = fen.split(" ")[0].split("/");
  return rows.flatMap((row) => {
    const squares = [];
    for (const symbol of row) {
      if (/\d/.test(symbol)) {
        for (let count = Number(symbol); count > 0; count -= 1) squares.push(null);
      } else {
        squares.push(symbol);
      }
    }
    return squares;
  });
}

function squareName(index) {
  return `${String.fromCharCode(97 + (index % 8))}${8 - Math.floor(index / 8)}`;
}

function renderCoordinates() {
  const rankCoordinates = document.querySelector("#rank-coordinates");
  const fileCoordinates = document.querySelector("#file-coordinates");
  const flipped = opponentMode === "bot" && humanColor === "black";
  rankCoordinates.replaceChildren();
  fileCoordinates.replaceChildren();
  for (let index = 0; index < 8; index += 1) {
    const label = document.createElement("span");
    label.textContent = flipped ? index + 1 : 8 - index;
    rankCoordinates.append(label);
  }
  for (let index = 0; index < 8; index += 1) {
    const label = document.createElement("span");
    label.textContent = String.fromCharCode(97 + (flipped ? 7 - index : index));
    fileCoordinates.append(label);
  }
}

function pieceColor(piece) {
  return piece === piece.toUpperCase() ? "white" : "black";
}

function pieceAssetName(piece) {
  return `${pieceColor(piece) === "white" ? "w" : "b"}${piece.toUpperCase()}`;
}

function pieceImage(piece) {
  const image = document.createElement("img");
  image.className = `piece ${pieceColor(piece)}`;
  image.src = `${boardElement.dataset.pieceBase}/${pieceAssetName(piece)}.svg`;
  image.alt = "";
  image.draggable = false;
  return image;
}

function renderBoard() {
  boardElement.replaceChildren();
  renderCoordinates();
  if (!game) return;
  const position = parseFen(game.fen);
  const flipped = opponentMode === "bot" && humanColor === "black";
  const botTurn = opponentMode === "bot" && game.turn !== humanColor;
  for (let displayIndex = 0; displayIndex < 64; displayIndex += 1) {
    const index = flipped ? 63 - displayIndex : displayIndex;
    const square = document.createElement("button");
    const name = squareName(index);
    const piece = position[index];
    square.type = "button";
    square.className = `square ${(Math.floor(displayIndex / 8) + displayIndex % 8) % 2 ? "dark-square" : "light-square"}`;
    square.dataset.square = name;
    square.disabled = isSubmittingMove || isBotThinking || botTurn;
    square.setAttribute("role", "gridcell");
    square.setAttribute("aria-label", `${name}${piece ? `, ${pieceColor(piece) === "white" ? "белая" : "чёрная"} фигура` : ""}`);
    square.setAttribute("aria-pressed", selectedSquare === name ? "true" : "false");
    if (piece) {
      square.append(pieceImage(piece));
    }
    if (selectedSquare === name) square.classList.add("selected");
    if (selectedSquare && game.legalMoves.some((move) => move.startsWith(selectedSquare) && move.slice(2, 4) === name)) {
      square.classList.add(piece ? "capture-target" : "legal-target");
    }
    square.addEventListener("click", () => selectSquare(name));
    boardElement.append(square);
  }
}

function renderPlayers() {
  const topColor = opponentMode === "bot" && humanColor === "black" ? "white" : "black";
  const bottomColor = topColor === "white" ? "black" : "white";
  const topIsHuman = opponentMode === "bot" && topColor === humanColor;
  const bottomIsHuman = opponentMode === "bot" && bottomColor === humanColor;
  const topName = document.querySelector("#top-player-name");
  const topCaption = document.querySelector("#top-player-caption");
  const topAvatar = document.querySelector("#top-player-avatar");
  const bottomName = document.querySelector("#bottom-player-name");
  const bottomCaption = document.querySelector("#bottom-player-caption");
  const bottomAvatar = document.querySelector("#bottom-player-avatar");

  topName.textContent = opponentMode === "bot" ? topIsHuman ? "Ты" : "Stockfish" : topColor === "white" ? "Белые" : "Чёрные";
  topCaption.textContent = opponentMode === "bot" ? topIsHuman ? "Твои фигуры" : `Stockfish · ${difficultyProfiles[botDifficulty].label}` : "Играйте по очереди";
  topAvatar.textContent = topColor === "white" ? "♙" : "♟";
  topAvatar.className = `player-avatar ${topColor === "white" ? "light-avatar" : "dark-avatar"}`;

  bottomName.textContent = opponentMode === "bot" ? bottomIsHuman ? "Ты" : "Stockfish" : bottomColor === "white" ? "Белые" : "Чёрные";
  bottomCaption.textContent = opponentMode === "bot" ? bottomIsHuman ? "Твои фигуры" : `Stockfish · ${difficultyProfiles[botDifficulty].label}` : "Играйте по очереди";
  bottomAvatar.textContent = bottomColor === "white" ? "♙" : "♟";
  bottomAvatar.className = `player-avatar ${bottomColor === "white" ? "light-avatar" : "dark-avatar"}`;

}

function renderStatus() {
  if (!game) {
    turnIndicator.textContent = "ПАРТИЯ НЕ ЗАГРУЖЕНА";
    statusTitle.textContent = requestError ? "Не удалось загрузить партию." : "Загружаем партию…";
    statusCopy.textContent = requestError || "Подключаемся к серверу.";
    document.querySelector("#game-status").textContent = "Подключение";
    return;
  }
  if (requestError) {
    statusTitle.textContent = "Не удалось обновить партию.";
    statusCopy.textContent = requestError;
    document.querySelector("#game-status").textContent = "Ошибка";
    return;
  }
  if (engineError) {
    statusTitle.textContent = "Не удалось запустить Stockfish.";
    statusCopy.textContent = engineError;
    document.querySelector("#game-status").textContent = "Ошибка";
    return;
  }
  const isWhite = game.turn === "white";
  const isBotTurn = opponentMode === "bot" && game.turn !== humanColor;
  const isFinished = game.status === "checkmate" || game.status === "draw";
  if (isFinished) {
    turnIndicator.textContent = game.status === "draw"
      ? "НИЧЬЯ"
      : game.result === "1-0" ? "БЕЛЫЕ ПОБЕДИЛИ" : "ЧЁРНЫЕ ПОБЕДИЛИ";
  } else if (opponentMode === "bot") {
    turnIndicator.textContent = isBotTurn ? "ХОД STOCKFISH" : "ТВОЙ ХОД";
  } else {
    turnIndicator.textContent = `ХОД ${isWhite ? "БЕЛЫХ" : "ЧЁРНЫХ"}`;
  }
  if (game.status === "checkmate") {
    statusTitle.textContent = `Мат! ${game.result === "1-0" ? "Белые победили." : "Чёрные победили."}`;
    statusCopy.textContent = "Начни новую партию и попробуй ещё раз.";
  } else if (game.status === "draw") {
    statusTitle.textContent = "Партия завершилась вничью.";
    statusCopy.textContent = "Начни новую партию, чтобы сыграть ещё.";
  } else if (mode === "puzzle") {
    statusTitle.textContent = puzzleSolved ? "Отлично! Задача решена." : "Ход чёрных — поставь мат.";
    statusCopy.textContent = puzzleSolved ? "Ферзь поставил мат одним ходом." : "Найди ход ферзём на h4.";
  } else if (opponentMode === "bot" && isBotTurn) {
    statusTitle.textContent = game.status === "check" ? "Шах! Stockfish ищет защиту…" : "Stockfish думает…";
    statusCopy.textContent = `Уровень: ${difficultyProfiles[botDifficulty].label}.`;
  } else if (game.status === "check") {
    statusTitle.textContent = `Шах ${isWhite ? "белому" : "чёрному"} королю!`;
    statusCopy.textContent = "Найди ход, который спасёт короля.";
  } else if (opponentMode === "bot") {
    statusTitle.textContent = "Твой ход.";
    statusCopy.textContent = "Выбери фигуру и найди сильный ход.";
  } else {
    statusTitle.textContent = `Ход ${isWhite ? "белых" : "чёрных"}.`;
    statusCopy.textContent = isWhite ? "Ты играешь за белых — сделай первый ход." : "Теперь ход соперника за чёрных.";
  }
  document.querySelector("#game-status").textContent = isFinished
    ? "Партия окончена"
    : mode === "puzzle" ? "Задача на мат" : opponentMode === "bot" ? "Игра против Stockfish" : "Всё готово";
}

function renderMoves() {
  moveList.replaceChildren();
  if (moveHistory.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty-moves";
    empty.textContent = mode === "puzzle" ? "Найди решающий ход" : "Твои ходы появятся здесь";
    moveList.append(empty);
  } else {
    for (let index = 0; index < moveHistory.length; index += 2) {
      const row = document.createElement("li");
      row.className = "move-row";
      const number = document.createElement("span");
      number.className = "move-number";
      number.textContent = `${Math.floor(index / 2) + 1}.`;
      row.append(number);
      for (const notation of moveHistory.slice(index, index + 2)) {
        const move = document.createElement("span");
        move.textContent = notation;
        row.append(move);
      }
      moveList.append(row);
    }
  }
  moveCount.textContent = `${moveHistory.length} ${moveHistory.length === 1 ? "ход" : moveHistory.length > 1 && moveHistory.length < 5 ? "хода" : "ходов"}`;
}

function renderOpponentControls() {
  const isLocked = isSubmittingMove || isBotThinking;
  document.querySelector("#mode-local").classList.toggle("active", opponentMode === "local");
  document.querySelector("#mode-local").setAttribute("aria-pressed", opponentMode === "local");
  document.querySelector("#mode-bot").classList.toggle("active", opponentMode === "bot");
  document.querySelector("#mode-bot").setAttribute("aria-pressed", opponentMode === "bot");
  document.querySelector("#mode-local").disabled = isLocked;
  document.querySelector("#mode-bot").disabled = isLocked;
  document.querySelector("#bot-settings").hidden = opponentMode !== "bot";
  document.querySelector("#human-color").value = humanColor;
  document.querySelector("#human-color").disabled = isLocked;
  document.querySelector("#bot-difficulty").value = botDifficulty;
  document.querySelector("#bot-difficulty").disabled = isLocked;
}

function render() {
  renderPlayers();
  renderOpponentControls();
  renderBoard();
  renderStatus();
  renderMoves();
  const isLocked = isSubmittingMove || isBotThinking;
  document.querySelector("#new-game").disabled = isLocked;
  document.querySelector("#start-puzzle").disabled = isLocked;
  document.querySelector(".puzzle-link").disabled = isLocked;
}

function getCsrfToken() {
  const cookie = document.cookie.split("; ").find((item) => item.startsWith("csrftoken="));
  return cookie ? cookie.slice("csrftoken=".length) : "";
}

async function fetchGame(url, method = "GET", payload = null) {
  const options = { method };
  if (method !== "GET") {
    options.headers = {
      "Content-Type": "application/json",
      "X-CSRFToken": getCsrfToken(),
    };
    options.body = JSON.stringify(payload || {});
  }
  const response = await fetch(url, options);
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("Сервер вернул некорректный ответ.");
  }
  if (!response.ok) {
    throw new Error(data.error || `Ошибка сервера: ${response.status}.`);
  }
  return data;
}

let authMode = "login";
let authenticatedUser = null;
const authDialog = document.querySelector("#auth-dialog");
const authForm = document.querySelector("#auth-form");

function authRequest(url, method = "GET", payload = null) {
  const options = { method, credentials: "same-origin" };
  if (method !== "GET") {
    options.headers = {
      "Content-Type": "application/json",
      "X-CSRFToken": getCsrfToken(),
    };
    options.body = JSON.stringify(payload || {});
  }
  return fetch(url, options);
}

function authErrorMessage(data) {
  if (typeof data.detail === "string") return data.detail;
  for (const [field, messages] of Object.entries(data)) {
    const message = Array.isArray(messages) ? messages[0] : messages;
    if (typeof message === "string") return `${field}: ${message}`;
  }
  return "Не удалось выполнить запрос. Попробуйте ещё раз.";
}

function renderAuth() {
  const signedIn = Boolean(authenticatedUser);
  document.querySelector("#auth-button").textContent = signedIn
    ? authenticatedUser.username
    : authMode === "register" ? "Создать аккаунт" : "Войти";
  document.querySelector("#auth-form").hidden = signedIn;
  document.querySelector(".auth-tabs").hidden = signedIn;
  document.querySelector(".auth-divider").hidden = signedIn;
  document.querySelector(".google-login")?.toggleAttribute("hidden", signedIn);
  document.querySelector(".google-unavailable")?.toggleAttribute("hidden", signedIn);
  document.querySelector("#account-summary").hidden = !signedIn;
  document.querySelector("#account-name").textContent = signedIn
    ? `${authenticatedUser.username} · ${authenticatedUser.email}`
    : "";
  document.querySelector("#account-rating").textContent = signedIn
    ? `Рейтинг: ${authenticatedUser.rating}`
    : "";
}

function setAuthMode(nextMode) {
  authMode = nextMode;
  const registering = authMode === "register";
  document.querySelector("#auth-login-tab").classList.toggle("active", !registering);
  document.querySelector("#auth-login-tab").setAttribute("aria-pressed", String(!registering));
  document.querySelector("#auth-register-tab").classList.toggle("active", registering);
  document.querySelector("#auth-register-tab").setAttribute("aria-pressed", String(registering));
  document.querySelector("#auth-title").textContent = registering ? "Создай аккаунт" : "Войди в профиль";
  document.querySelector("#auth-submit").textContent = registering ? "Зарегистрироваться" : "Войти";
  document.querySelector("#auth-username-field").hidden = !registering;
  document.querySelector("#auth-email-field").hidden = !registering;
  document.querySelector("#auth-identifier-field").hidden = registering;
  document.querySelector("#auth-username").required = registering;
  document.querySelector("#auth-email").required = registering;
  document.querySelector("#auth-identifier").required = !registering;
  document.querySelector("#auth-password").autocomplete = registering ? "new-password" : "current-password";
  document.querySelector("#auth-feedback").textContent = "";
  renderAuth();
}

async function loadAuthenticatedUser() {
  const response = await authRequest("/api/auth/me/");
  if (response.ok) {
    authenticatedUser = await response.json();
    renderAuth();
    return;
  }
  if (response.status !== 401) {
    document.querySelector("#auth-feedback").textContent = "Не удалось загрузить профиль.";
    return;
  }
  const refreshed = await authRequest("/api/auth/refresh/", "POST");
  if (refreshed.ok) authenticatedUser = await refreshed.json();
  renderAuth();
}

document.querySelector("#auth-button").addEventListener("click", async () => {
  if (!authenticatedUser) {
    setAuthMode("login");
    authDialog.showModal();
    return;
  }
  const response = await authRequest("/api/auth/me/");
  if (response.ok) authenticatedUser = await response.json();
  renderAuth();
  authDialog.showModal();
});
document.querySelector("#auth-login-tab").addEventListener("click", () => setAuthMode("login"));
document.querySelector("#auth-register-tab").addEventListener("click", () => setAuthMode("register"));
authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const feedback = document.querySelector("#auth-feedback");
  const formData = new FormData(authForm);
  const payload = authMode === "register"
    ? {
      username: formData.get("username"),
      email: formData.get("email"),
      password: formData.get("password"),
    }
    : {
      identifier: formData.get("identifier"),
      password: formData.get("password"),
    };
  const endpoint = authMode === "register" ? "/api/auth/register/" : "/api/auth/login/";
  document.querySelector("#auth-submit").disabled = true;
  feedback.textContent = "";
  try {
    const response = await authRequest(endpoint, "POST", payload);
    const data = await response.json();
    if (!response.ok) throw new Error(authErrorMessage(data));
    authenticatedUser = data;
    renderAuth();
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    document.querySelector("#auth-submit").disabled = false;
  }
});
document.querySelector("#auth-logout").addEventListener("click", async () => {
  const response = await authRequest("/api/auth/logout/", "POST");
  if (!response.ok) {
    document.querySelector("#auth-feedback").textContent = "Не удалось завершить сеанс.";
    return;
  }
  authenticatedUser = null;
  renderAuth();
  setAuthMode("login");
});
loadAuthenticatedUser();

function rejectEngineRequests(error) {
  engineFailure = error;
  if (engineInitializationReject) engineInitializationReject(error);
  for (const waiter of engineReadyWaiters.splice(0)) {
    clearTimeout(waiter.timeout);
    waiter.reject(error);
  }
  if (engineSearch) {
    clearTimeout(engineSearch.timeout);
    engineSearch.reject(error);
    engineSearch = null;
  }
  if (engineWorker) {
    engineWorker.terminate();
    engineWorker = null;
  }
}

function handleEngineMessage(event) {
  const line = String(event.data).trim();
  if (line === "uciok" && engineInitializationResolve) {
    engineInitializationResolve();
    return;
  }
  if (line === "readyok") {
    const waiter = engineReadyWaiters.shift();
    if (waiter) {
      clearTimeout(waiter.timeout);
      waiter.resolve();
    }
    return;
  }
  if (line.startsWith("bestmove ") && engineSearch) {
    const search = engineSearch;
    engineSearch = null;
    clearTimeout(search.timeout);
    const move = line.match(/^bestmove\s+([a-h][1-8][a-h][1-8][qrbn]?)(?:\s|$)/)?.[1];
    if (move) search.resolve(move);
    else search.reject(new Error("Stockfish не нашёл допустимый ход."));
  }
}

function ensureEngine() {
  if (engineFailure) return Promise.reject(engineFailure);
  if (engineInitialization) return engineInitialization;

  engineWorker = new Worker(boardElement.dataset.engineUrl);
  engineWorker.addEventListener("message", handleEngineMessage);
  engineWorker.addEventListener("error", (event) => {
    rejectEngineRequests(new Error(event.message || "Не удалось загрузить Stockfish."));
  });
  engineInitialization = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      rejectEngineRequests(new Error("Stockfish не ответил при запуске."));
    }, 20000);
    engineInitializationResolve = () => {
      clearTimeout(timeout);
      engineInitializationResolve = null;
      engineInitializationReject = null;
      resolve();
    };
    engineInitializationReject = (error) => {
      clearTimeout(timeout);
      engineInitializationResolve = null;
      engineInitializationReject = null;
      reject(error);
    };
  });
  engineWorker.postMessage("uci");
  return engineInitialization;
}

function waitForEngineReady() {
  return new Promise((resolve, reject) => {
    const waiter = {
      resolve,
      reject,
      timeout: setTimeout(() => {
        engineReadyWaiters = engineReadyWaiters.filter((candidate) => candidate !== waiter);
        reject(new Error("Stockfish долго отвечает на настройку."));
      }, 10000),
    };
    engineReadyWaiters.push(waiter);
    engineWorker.postMessage("isready");
  });
}

async function searchEngineMove(fen) {
  await ensureEngine();
  const profile = difficultyProfiles[botDifficulty];
  engineWorker.postMessage(`setoption name Skill Level value ${profile.skill}`);
  await waitForEngineReady();
  engineWorker.postMessage(`position fen ${fen}`);
  const movePromise = new Promise((resolve, reject) => {
    engineSearch = {
      resolve,
      reject,
      timeout: setTimeout(() => {
        engineSearch = null;
        engineWorker.postMessage("stop");
        reject(new Error("Stockfish не успел выбрать ход."));
      }, 30000),
    };
  });
  engineWorker.postMessage(`go depth ${profile.depth}`);
  return movePromise;
}

async function maybePlayBotTurn() {
  if (
    !game ||
    opponentMode !== "bot" ||
    mode === "puzzle" ||
    game.turn === humanColor ||
    game.status === "checkmate" ||
    game.status === "draw" ||
    isSubmittingMove ||
    isBotThinking
  ) return;

  isBotThinking = true;
  engineError = null;
  render();
  try {
    const move = await searchEngineMove(game.fen);
    isBotThinking = false;
    await playMove(move);
  } catch (error) {
    isBotThinking = false;
    engineError = error.message;
    render();
  }
}

function selectSquare(square) {
  if (
    !game ||
    isSubmittingMove ||
    isBotThinking ||
    (opponentMode === "bot" && game.turn !== humanColor) ||
    game.status === "checkmate" ||
    game.status === "draw"
  ) return;
  const matchingMoves = selectedSquare
    ? game.legalMoves.filter((move) => move.startsWith(selectedSquare) && move.slice(2, 4) === square)
    : [];
  if (matchingMoves.length > 1) {
    showPromotionPicker(matchingMoves);
    return;
  }
  if (matchingMoves.length === 1) {
    playMove(matchingMoves[0]);
    return;
  }
  const position = parseFen(game.fen);
  const piece = position[(8 - Number(square[1])) * 8 + square.charCodeAt(0) - 97];
  if (piece && (game.turn === "white" ? piece === piece.toUpperCase() : piece === piece.toLowerCase())) {
    selectedSquare = square;
  } else {
    selectedSquare = null;
  }
  renderBoard();
}

function showPromotionPicker(moves) {
  pendingPromotionMoves = moves;
  for (const button of promotionDialog.querySelectorAll("[data-promotion]")) {
    const piece = button.dataset.promotion;
    const asset = `${game.turn === "white" ? "w" : "b"}${piece.toUpperCase()}`;
    const image = document.createElement("img");
    image.src = `${boardElement.dataset.pieceBase}/${asset}.svg`;
    image.alt = "";
    button.replaceChildren(image);
  }
  promotionDialog.showModal();
}

async function playMove(move) {
  selectedSquare = null;
  isSubmittingMove = true;
  requestError = null;
  engineError = null;
  render();
  try {
    game = await fetchGame("/api/game/move/", "POST", { move });
    moveHistory = game.history;
    mode = game.mode;
    puzzleSolved = mode === "puzzle" && game.status === "checkmate";
  } catch (error) {
    requestError = error.message;
  } finally {
    isSubmittingMove = false;
    render();
  }
  if (!requestError && !engineError) await maybePlayBotTurn();
}

async function startNewGame() {
  selectedSquare = null;
  requestError = null;
  engineError = null;
  isSubmittingMove = true;
  render();
  try {
    game = await fetchGame("/api/game/new/", "POST");
    moveHistory = game.history;
    mode = game.mode;
    puzzleSolved = false;
  } catch (error) {
    requestError = error.message;
  } finally {
    isSubmittingMove = false;
    render();
  }
  if (!requestError && !engineError) await maybePlayBotTurn();
}

async function startPuzzle() {
  selectedSquare = null;
  requestError = null;
  engineError = null;
  opponentMode = "local";
  localStorage.setItem("chess-opponent-mode", opponentMode);
  isSubmittingMove = true;
  render();
  try {
    game = await fetchGame("/api/puzzle/start/", "POST");
    moveHistory = game.history;
    mode = game.mode;
    puzzleSolved = false;
  } catch (error) {
    requestError = error.message;
  } finally {
    isSubmittingMove = false;
    render();
  }
}

async function loadCurrentGame() {
  requestError = null;
  isSubmittingMove = true;
  render();
  try {
    game = await fetchGame("/api/game/");
    moveHistory = game.history;
    mode = game.mode;
    puzzleSolved = mode === "puzzle" && game.status === "checkmate";
  } catch (error) {
    requestError = error.message;
  } finally {
    isSubmittingMove = false;
    render();
  }
  if (!requestError && !engineError) await maybePlayBotTurn();
}

async function changeOpponentMode(nextMode) {
  if (nextMode === opponentMode) return;
  opponentMode = nextMode;
  localStorage.setItem("chess-opponent-mode", opponentMode);
  engineError = null;
  selectedSquare = null;
  render();
  await startNewGame();
}

const lessons = {
  pieces: {
    eyebrow: "УРОК 01 · ОСНОВЫ",
    title: "Как ходят фигуры",
    content: "<p><strong>Пешка</strong> ходит вперёд на одну клетку (или на две со стартовой позиции), а бьёт по диагонали.</p><p><strong>Ладья</strong> движется по горизонтали и вертикали. <strong>Слон</strong> — по диагоналям. Дальше всех ходит <strong>ферзь</strong>: и так, и так.</p><p><strong>Конь</strong> делает ход буквой «Г» и умеет перепрыгивать через фигуры. <strong>Король</strong> ходит на одну клетку в любом направлении — защищай его!</p>",
  },
  check: {
    eyebrow: "УРОК 02 · ПРАВИЛА",
    title: "Шах и мат",
    content: "<p><strong>Шах</strong> — это нападение на короля. На шах нужно ответить: уйти королём, закрыться другой фигурой или взять атакующую фигуру.</p><p><strong>Мат</strong> — шах, от которого нет спасения. Цель партии — поставить мат королю соперника, сохранив своего.</p><p>Королей нельзя оставлять рядом или делать ход под шах. Если ходов нет, но шаха нет — это пат.</p>",
  },
};

document.querySelector("#new-game").addEventListener("click", startNewGame);
document.querySelector("#start-puzzle").addEventListener("click", startPuzzle);
document.querySelector(".puzzle-link").addEventListener("click", startPuzzle);
document.querySelector("#mode-local").addEventListener("click", () => changeOpponentMode("local"));
document.querySelector("#mode-bot").addEventListener("click", () => changeOpponentMode("bot"));
document.querySelector("#human-color").addEventListener("change", (event) => {
  humanColor = event.target.value;
  localStorage.setItem("chess-human-color", humanColor);
  engineError = null;
  startNewGame();
});
document.querySelector("#bot-difficulty").addEventListener("change", (event) => {
  if (!Object.hasOwn(difficultyProfiles, event.target.value)) return;
  botDifficulty = event.target.value;
  localStorage.setItem("chess-bot-difficulty", botDifficulty);
  render();
});
document.querySelector("#appearance-button").addEventListener("click", () => appearanceDialog.showModal());
themeSelect.addEventListener("change", () => {
  if (!boardThemes.has(themeSelect.value)) return;
  document.body.dataset.boardTheme = themeSelect.value;
  localStorage.setItem("chess-board-theme", themeSelect.value);
});
const savedTheme = localStorage.getItem("chess-board-theme");
document.body.dataset.boardTheme = boardThemes.has(savedTheme) ? savedTheme : "green";
themeSelect.value = document.body.dataset.boardTheme;
document.querySelectorAll(".lesson-card").forEach((card) => {
  card.querySelector("button").addEventListener("click", () => {
    const lesson = lessons[card.dataset.lesson];
    document.querySelector("#dialog-eyebrow").textContent = lesson.eyebrow;
    document.querySelector("#dialog-title").textContent = lesson.title;
    document.querySelector("#dialog-content").innerHTML = lesson.content;
    document.querySelector("#lesson-dialog").showModal();
  });
});
document.querySelector("#dialog-done").addEventListener("click", () => document.querySelector("#lesson-dialog").close());
promotionDialog.addEventListener("click", (event) => {
  const button = event.target instanceof Element ? event.target.closest("[data-promotion]") : null;
  if (!button) return;
  const move = pendingPromotionMoves.find((candidate) => candidate.endsWith(button.dataset.promotion));
  promotionDialog.close();
  if (move) playMove(move);
});
promotionDialog.addEventListener("close", () => {
  pendingPromotionMoves = [];
});

loadCurrentGame();
