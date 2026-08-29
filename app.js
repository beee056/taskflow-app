let currentFileName = "タスク一覧";
let taskTree = [];
let snoozedTasks = [];
let draggedTaskId = null;
let selectedTaskId = null;
let selectedTaskIds = new Set();
let isComposing = false;

// ポモドーロタイマー管理
let pomodoroInterval = null;
let pomodoroRemaining = 25 * 60; // 25分
let isPomodoroRunning = false;
let currentFocusTaskId = null;

// アンビエントBGM (Web Audio API)
let ambientAudioEl = null;
let currentBgmType = "none";

// AIブレスト用
let currentBrainstormTaskId = null;
let currentBrainstormIdeas = [];

// アンドゥ・リドゥ履歴スタック
let historyStack = [];
let redoStack = [];
const MAX_HISTORY = 50;

// 画面表示モード ("list" | "mindmap")
let currentViewMode = "list";
let currentSearchQuery = "";
let deferredPwaPrompt = null;
let fullMarkmapInstance = null;

// --- 初期化 ---
document.addEventListener("DOMContentLoaded", async () => {
    await TaskStorage.init();
    if (window.TaskGDrive) {
        await window.TaskGDrive.init();
    }
    loadFilesList();
    setupEventListeners();
    setupGlobalShortcuts();
    setupSnoozeDropZone();
    setupFocusModeEvents();
    setupMindmapEvents();
    setupBrainstormEvents();
    setupSettingsEvents();
    setupBoxSelection();
    updateStreak();
    setInterval(updateSnoozeTimers, 60000);
});

// --- ストリーク管理 ---
function updateStreak() {
    const today = new Date().toISOString().split('T')[0];
    const lastDate = localStorage.getItem("taskflow_last_date");
    let streak = parseInt(localStorage.getItem("taskflow_streak") || "1");

    if (lastDate) {
        const last = new Date(lastDate);
        const curr = new Date(today);
        const diffDays = Math.round((curr - last) / (1000 * 60 * 60 * 24));
        if (diffDays === 1) {
            streak += 1;
            localStorage.setItem("taskflow_streak", streak);
            localStorage.setItem("taskflow_last_date", today);
        } else if (diffDays > 1) {
            streak = 1;
            localStorage.setItem("taskflow_streak", streak);
            localStorage.setItem("taskflow_last_date", today);
        }
    } else {
        localStorage.setItem("taskflow_last_date", today);
        localStorage.setItem("taskflow_streak", "1");
    }

    const streakEl = document.getElementById("streakCount");
    if (streakEl) streakEl.textContent = `${streak}日連続`;
}

// --- 履歴記録 ---
function pushHistory() {
    collectTreeData();
    const snapshot = JSON.stringify({
        tasks: taskTree,
        snoozed: snoozedTasks
    });
    if (historyStack.length === 0 || historyStack[historyStack.length - 1] !== snapshot) {
        historyStack.push(snapshot);
        if (historyStack.length > MAX_HISTORY) historyStack.shift();
        redoStack = [];
    }
}

function undo() {
    if (historyStack.length <= 1) {
        showToast("これ以上戻せません", "info");
        return;
    }
    const current = historyStack.pop();
    redoStack.push(current);
    
    const previous = historyStack[historyStack.length - 1];
    if (previous) {
        const parsed = JSON.parse(previous);
        taskTree = parsed.tasks || [];
        snoozedTasks = parsed.snoozed || [];
        renderTree();
        renderSnoozedTasks();
        renderActiveMindmap();
        saveFileData(false, false);
        showToast("元に戻しました (Ctrl+Z)", "info");
    }
}

function redo() {
    if (redoStack.length === 0) {
        showToast("これ以上やり直せません", "info");
        return;
    }
    const next = redoStack.pop();
    historyStack.push(next);
    
    const parsed = JSON.parse(next);
    taskTree = parsed.tasks || [];
    snoozedTasks = parsed.snoozed || [];
    renderTree();
    renderSnoozedTasks();
    renderActiveMindmap();
    saveFileData(false, false);
    showToast("やり直しました (Ctrl+Y)", "info");
}

// --- イベント設定 ---
function setupEventListeners() {
    setupLongPressListeners();
    bindMindmapToolbarEvents();


    document.getElementById("btnMobileMoveUp")?.addEventListener("click", () => {
        if (selectedTaskId) moveTaskUp(selectedTaskId);
    });
    document.getElementById("btnMobileMoveDown")?.addEventListener("click", () => {
        if (selectedTaskId) moveTaskDown(selectedTaskId);
    });

    document.getElementById("btnCloseSettingsModal")?.addEventListener("click", closeSettingsModal);
    document.getElementById("btnSettings")?.addEventListener("click", openSettingsModal);


    // 📱 モバイルアクションシート (︙ メニュー)
    const sheetModal = document.getElementById("mobileActionSheetModal");
    const openSheet = () => sheetModal?.classList.remove("hidden");
    const closeSheet = () => sheetModal?.classList.add("hidden");

    document.getElementById("btnMobileMenuOpen")?.addEventListener("click", openSheet);
    document.getElementById("btnMobileActionSheetBackdrop")?.addEventListener("click", closeSheet);
    document.getElementById("btnSheetClose")?.addEventListener("click", closeSheet);

    document.getElementById("btnSheetAi")?.addEventListener("click", () => { closeSheet(); openCommandPalette(); });
    document.getElementById("btnSheetMarkdown")?.addEventListener("click", () => { closeSheet(); openMarkdownEditorModal(); });
    document.getElementById("btnSheetArchive")?.addEventListener("click", () => { closeSheet(); openArchiveModal(); });
    document.getElementById("btnSheetPomodoro")?.addEventListener("click", () => { closeSheet(); document.getElementById("pomodoroModal")?.classList.remove("hidden"); });
    document.getElementById("btnSheetExportJson")?.addEventListener("click", () => { closeSheet(); exportJsonFile(); });
    document.getElementById("btnSheetImportJson")?.addEventListener("click", () => { closeSheet(); document.getElementById("jsonFileInput")?.click(); });
    document.getElementById("btnSheetExportOpml")?.addEventListener("click", () => { closeSheet(); exportOpmlFile(); });
    document.getElementById("btnSheetExportHtml")?.addEventListener("click", () => { closeSheet(); exportStandaloneHtmlFile(); });
    document.getElementById("btnSheetSettings")?.addEventListener("click", () => { closeSheet(); openSettingsModal(); });

    // 🔍 モバイル検索トグル
    document.getElementById("btnMobileSearchToggle")?.addEventListener("click", () => {
        const wrap = document.getElementById("searchBarWrapper");
        const input = document.getElementById("taskSearchInput");
        if (wrap) {
            wrap.classList.toggle("hidden");
            if (!wrap.classList.contains("hidden")) input?.focus();
        }
    });

    // 🗺️ ビュー切り替えボタン
    document.getElementById("btnToggleList")?.addEventListener("click", () => switchView("list"));
    document.getElementById("btnToggleMindmap")?.addEventListener("click", () => switchView("mindmap"));
    document.getElementById("btnReturnToList")?.addEventListener("click", () => switchView("list"));
    document.getElementById("btnFitMindmap")?.addEventListener("click", () => {
        renderActiveMindmap();
    });
    document.getElementById("btnMindmapAddRoot")?.addEventListener("click", () => {
        pushHistory();
        const newTask = { id: generateId(), text: "新規タスク", completed: false, children: [] };
        taskTree.push(newTask);
        renderActiveMindmap();
        saveFileData();
    });

    // 🎯 ポモドーロ
    document.getElementById("btnFocusMode")?.addEventListener("click", () => {
        document.getElementById("pomodoroModal")?.classList.remove("hidden");
    });
    document.getElementById("btnClosePomodoro")?.addEventListener("click", () => {
        document.getElementById("pomodoroModal")?.classList.add("hidden");
    });

    // 🤖 AIツール ドロップダウン (Desktop)
    const aiBtn = document.getElementById("btnAiTools");
    const aiDrop = document.getElementById("aiDropdown");
    aiBtn?.addEventListener("click", (e) => {
        e.stopPropagation();
        aiDrop?.classList.toggle("hidden");
    });
    document.addEventListener("click", () => aiDrop?.classList.add("hidden"));

    // 📱 キーボード連動スマートツールバー
    document.addEventListener("focusin", (e) => {
        if (e.target.classList && e.target.classList.contains("task-input")) {
            document.getElementById("mobileActionBar")?.classList.add("active");
            document.getElementById("btnMobileFab")?.classList.add("opacity-0", "pointer-events-none");
        }
    });
    // 📱 モバイル 1行上下移動ボタン
    document.getElementById("btnMobileMoveUp")?.addEventListener("click", (e) => {
        e.preventDefault();
        const activeId = getActiveOrSelectedTaskId();
        if (activeId) moveTaskUp(activeId);
    });
    document.getElementById("btnMobileMoveDown")?.addEventListener("click", (e) => {
        e.preventDefault();
        const activeId = getActiveOrSelectedTaskId();
        if (activeId) moveTaskDown(activeId);
    });


    // 📝 Markdown モーダル
    document.getElementById("btnOpenMarkdownModal")?.addEventListener("click", openMarkdownEditorModal);
    document.getElementById("btnCloseMarkdownModal")?.addEventListener("click", closeMarkdownEditorModal);
    document.getElementById("btnCancelMarkdownModal")?.addEventListener("click", closeMarkdownEditorModal);
    document.getElementById("btnSaveMarkdownModal")?.addEventListener("click", saveMarkdownFromModal);
    document.getElementById("markdownEditTextarea")?.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
            e.preventDefault();
            saveMarkdownFromModal();
        }
    });

    // 📁 アーカイブ モーダル
    document.getElementById("btnOpenArchiveModal")?.addEventListener("click", openArchiveModal);
    document.getElementById("btnCloseArchiveModal")?.addEventListener("click", closeArchiveModal);
    document.getElementById("btnOkArchiveModal")?.addEventListener("click", closeArchiveModal);
    document.getElementById("btnArchiveCurrentCompleted")?.addEventListener("click", archiveCurrentCompletedTasks);
    document.getElementById("btnClearArchiveLog")?.addEventListener("click", async () => {
        const ok = await showCustomConfirm("アーカイブログの消去", "すべての完了アーカイブログを消去しますか？");
        if (ok) {
            await TaskStorage.saveArchiveLogs([]);
            renderArchiveLogs();
            showToast("アーカイブログを消去しました", "info");
        }
    });
    document.getElementById("btnCopyArchiveText")?.addEventListener("click", async () => {
        const logs = await TaskStorage.getArchiveLogs();
        const text = logs.map(l => `- [x] ${l.text} (${l.completedAt}) [${l.fileName}]`).join("\n");
        navigator.clipboard.writeText(text);
        showToast("アーカイブログをクリップボードにコピーしました！", "success");
    });

    // 📄 自己完結HTMLエクスポート
    document.getElementById("btnExportHtml")?.addEventListener("click", exportStandaloneHtmlFile);

    // 📱 スマホ用 FAB ボタン
    document.getElementById("btnMobileFab")?.addEventListener("click", () => {
        pushHistory();
        const newTask = { id: generateId(), text: "", completed: false, children: [] };
        taskTree.push(newTask);
        renderTree();
        focusTaskInput(newTask.id);
        saveFileData();
    });

    // ⏳ スヌーズ自動復帰タイマー開始
    startSnoozeAutoWakeWatcher();


    // ⌨️ コマンドパレットのイベント
    const cmdInput = document.getElementById("cmdInput");
    cmdInput?.addEventListener("input", (e) => {
        selectedCmdIndex = 0;
        renderCommandList(e.target.value);
    });
    cmdInput?.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") {
            e.preventDefault();
            selectedCmdIndex = (selectedCmdIndex + 1) % (filteredCommands.length || 1);
            renderCommandList(cmdInput.value);
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            selectedCmdIndex = (selectedCmdIndex - 1 + filteredCommands.length) % (filteredCommands.length || 1);
            renderCommandList(cmdInput.value);
        } else if (e.key === "Enter") {
            e.preventDefault();
            if (filteredCommands[selectedCmdIndex]) {
                const action = filteredCommands[selectedCmdIndex].action;
                closeCommandPalette();
                action();
            }
        } else if (e.key === "Escape") {
            e.preventDefault();
            closeCommandPalette();
        }
    });

    document.getElementById("commandPaletteModal")?.addEventListener("click", (e) => {
        if (e.target.id === "commandPaletteModal") closeCommandPalette();
    });

    // 📂 OPML 入出力
    document.getElementById("btnExportOpml")?.addEventListener("click", exportOpmlFile);
    document.getElementById("btnImportOpml")?.addEventListener("click", () => {
        document.getElementById("opmlFileInput")?.click();
    });
    document.getElementById("opmlFileInput")?.addEventListener("change", handleOpmlImport);


    // ❓ 操作ヘルプモーダル
    document.getElementById("btnHelpModal")?.addEventListener("click", openHelpModal);
    document.getElementById("btnCloseHelpModal")?.addEventListener("click", closeHelpModal);
    document.getElementById("btnOkHelpModal")?.addEventListener("click", closeHelpModal);

    // 🔍 リアルタイム検索
    const searchInput = document.getElementById("taskSearchInput");
    const searchClear = document.getElementById("btnSearchClear");
    searchInput?.addEventListener("input", (e) => {
        currentSearchQuery = e.target.value.trim().toLowerCase();
        if (currentSearchQuery) {
            searchClear?.classList.remove("hidden");
        } else {
            searchClear?.classList.add("hidden");
        }
        renderTree();
    });
    searchClear?.addEventListener("click", () => {
        if (searchInput) searchInput.value = "";
        currentSearchQuery = "";
        searchClear.classList.add("hidden");
        document.getElementById("searchMatchCount")?.classList.add("hidden");
        renderTree();
    });

    // 📲 PWA インストールボタン
    window.addEventListener("beforeinstallprompt", (e) => {
        e.preventDefault();
        deferredPwaPrompt = e;
        const btn = document.getElementById("btnPwaInstall");
        if (btn) {
            btn.classList.remove("hidden");
            btn.classList.add("flex");
        }
    });

    document.getElementById("btnPwaInstall")?.addEventListener("click", async () => {
        if (!deferredPwaPrompt) return;
        deferredPwaPrompt.prompt();
        const { outcome } = await deferredPwaPrompt.userChoice;
        if (outcome === "accepted") {
            showToast("アプリをインストールしました！", "success");
        }
        deferredPwaPrompt = null;
        document.getElementById("btnPwaInstall")?.classList.add("hidden");
    });

    // ⚡ オンライン / オフライン自動検知＆自動再同期
    window.addEventListener("online", async () => {
        showToast("🟢 オンライン復帰: クラウドと自動同期します", "success");
        if (window.TaskGDrive && window.TaskGDrive.isConnected()) {
            await window.TaskGDrive.syncAll();
            await loadFilesList();
        }
    });

    window.addEventListener("offline", () => {
        showToast("⚡ オフライン: データは端末内に安全に保存されています", "info");
    });

    document.getElementById("fileSelector")?.addEventListener("change", (e) => {
        currentFileName = e.target.value;
        loadFileData(currentFileName);
    });

    document.getElementById("btnNewFile")?.addEventListener("click", createNewFile);
    document.getElementById("btnDeleteCompleted")?.addEventListener("click", deleteCompletedTasks);
    document.getElementById("btnClearAll")?.addEventListener("click", clearAllTasks);
    document.getElementById("btnExportJson")?.addEventListener("click", exportJsonFile);
    document.getElementById("btnImportJson")?.addEventListener("click", () => {
        document.getElementById("jsonFileInput")?.click();
    });
    document.getElementById("jsonFileInput")?.addEventListener("change", handleJsonImport);
    document.getElementById("btnSave")?.addEventListener("click", () => saveFileData(true));
    document.getElementById("btnShareLink")?.addEventListener("click", copyShareLink);
    document.getElementById("btnOpenFolder")?.addEventListener("click", openStorageFolder);

    // 左下フローティング ＋ ボタン
    
    // 📱 モバイルクイック操作バーのイベント
    document.getElementById("btnMobileIndent")?.addEventListener("click", (e) => {
        e.preventDefault();
        const activeId = getActiveOrSelectedTaskId();
        if (activeId) indentTask(activeId);
    });
    document.getElementById("btnMobileOutdent")?.addEventListener("click", (e) => {
        e.preventDefault();
        const activeId = getActiveOrSelectedTaskId();
        if (activeId) outdentTask(activeId);
    });
    document.getElementById("btnMobileBold")?.addEventListener("click", (e) => {
        e.preventDefault();
        const activeId = getActiveOrSelectedTaskId();
        if (activeId) toggleTaskFormat(activeId, 'isBold');
    });
    document.getElementById("btnMobileRed")?.addEventListener("click", (e) => {
        e.preventDefault();
        const activeId = getActiveOrSelectedTaskId();
        if (activeId) toggleTaskFormat(activeId, 'isRed');
    });
    document.getElementById("btnMobileAi")?.addEventListener("click", (e) => {
        e.preventDefault();
        const activeId = getActiveOrSelectedTaskId();
        if (activeId) {
            const task = findTaskById(activeId);
            if (task) decomposeTaskWithAi(task);
        }
    });
    document.getElementById("btnMobileDelete")?.addEventListener("click", (e) => {
        e.preventDefault();
        const activeId = getActiveOrSelectedTaskId();
        if (activeId) {
            pushHistory();
            deleteTask(activeId);
            renderActiveMindmap();
            showToast("タスクを削除しました", "info");
        }
    });

    document.getElementById("btnGlobalAdd")?.addEventListener("click", () => {
        if (taskTree.length === 1 && !taskTree[0].text.trim() && (!taskTree[0].children || taskTree[0].children.length === 0)) {
            focusTaskInput(taskTree[0].id);
            return;
        }
        pushHistory();
        const newTask = { id: generateId(), text: "", completed: false, children: [] };
        taskTree.push(newTask);
        renderTree();
        renderActiveMindmap();
        focusTaskInput(newTask.id);
        saveFileData();
    });

    // 🎯 フォーカスモード
    document.getElementById("btnFocusMode")?.addEventListener("click", openFocusMode);
    
    // 📢 Slack/Teamsチャット共有
    document.getElementById("btnChatShare")?.addEventListener("click", openChatShareModal);
    document.getElementById("btnCloseChatShare")?.addEventListener("click", () => {
        document.getElementById("chatShareModal")?.classList.add("hidden");
    });
    document.getElementById("btnCopyChatShare")?.addEventListener("click", copyChatShareText);

    // 📊 AI日報生成
    document.getElementById("btnDailyReport")?.addEventListener("click", generateDailyReport);
    document.getElementById("btnCloseDailyReport")?.addEventListener("click", () => {
        document.getElementById("dailyReportModal")?.classList.add("hidden");
    });
    document.getElementById("btnCopyDailyReport")?.addEventListener("click", copyDailyReportText);

    // ⚡ 優先度仕分け
    document.getElementById("btnPrioritySort")?.addEventListener("click", runPrioritySort);

    // 🎙️ 音声入力
    document.getElementById("btnVoiceInput")?.addEventListener("click", startVoiceRecognition);

    // AI抽出モーダル
    document.getElementById("btnAiExtract")?.addEventListener("click", () => {
        document.getElementById("aiModal")?.classList.remove("hidden");
        document.getElementById("aiInputText")?.focus();
    });
    document.getElementById("btnCloseAiModal")?.addEventListener("click", () => {
        document.getElementById("aiModal")?.classList.add("hidden");
    });
    document.getElementById("btnCancelAi")?.addEventListener("click", () => {
        document.getElementById("aiModal")?.classList.add("hidden");
    });
    document.getElementById("btnRunAiExtract")?.addEventListener("click", runAiExtract);

    document.addEventListener("click", (e) => {
        if (!document.getElementById("mentionPopup")?.contains(e.target)) {
            hideMentionPopup();
        }
        if (!e.target.closest(".task-item") && !document.getElementById("focusOverlay")?.contains(e.target) && !isBoxSelecting) {
            if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
                clearRowSelection();
            }
        }
    });
}

// --- グローバルショートカット ---
function setupGlobalShortcuts() {
    window.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
            if (document.activeElement.tagName !== "INPUT" || selectedTaskId) {
                e.preventDefault();
                undo();
            }
        }
        else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) {
            e.preventDefault();
            redo();
        }
        else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            saveFileData(true);
        }
        else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
            e.preventDefault();
            openFocusMode();
        }
        else if (e.key === "Escape") {
            closeFocusMode();
            clearRowSelection();
        }
        
        // 複数選択 or 単一選択行のキー操作 (フォーカスがinput外の時)
        if (selectedTaskIds.size > 0 && document.activeElement.tagName !== "INPUT") {
            if (e.key === "Delete" || e.key === "Backspace") {
                e.preventDefault();
                pushHistory();
                const idsToDelete = Array.from(selectedTaskIds);
                idsToDelete.forEach(id => removeTaskById(id));
                if (taskTree.length === 0) {
                    taskTree = [{ id: generateId(), text: "", completed: false, children: [] }];
                }
                clearRowSelection();
                renderTree();
                renderActiveMindmap();
                saveFileData();
                showToast("選択したタスクを削除しました", "info");
            }
            else if (e.key === "Enter") {
                e.preventDefault();
                if (selectedTaskId) {
                    const task = findTaskById(selectedTaskId);
                    if (task && !task.text.trim()) {
                        focusTaskInput(selectedTaskId);
                    } else {
                        insertNewTaskAfter(selectedTaskId);
                    }
                }
            }
            else if (e.key === "F2" && selectedTaskId) {
                e.preventDefault();
                focusTaskInput(selectedTaskId);
            }
            else if (e.key === "Tab" && !e.shiftKey && selectedTaskId) {
                e.preventDefault();
                indentTask(selectedTaskId);
            }
            else if (e.key === "Tab" && e.shiftKey && selectedTaskId) {
                e.preventDefault();
                outdentTask(selectedTaskId);
            }
            else if (e.key === "ArrowDown" && selectedTaskId) {
                e.preventDefault();
                navigateSelectedRow(1);
            }
            else if (e.key === "ArrowUp" && selectedTaskId) {
                e.preventDefault();
                navigateSelectedRow(-1);
            }
        }
    });
}

// --- 🧠 画面表示モード管理 (リスト / 全画面マインドマップ) ---
function setupMindmapEvents() {
    document.getElementById("btnViewList")?.addEventListener("click", () => setViewMode("list"));
    document.getElementById("btnViewMindmap")?.addEventListener("click", () => setViewMode("mindmap"));
    document.getElementById("btnCloseMindmap")?.addEventListener("click", () => setViewMode("list"));
    
    document.getElementById("btnFitMindmap")?.addEventListener("click", () => {
        if (fullMarkmapInstance) fullMarkmapInstance.fit();
    });

    document.getElementById("btnAddRootFromMindmap")?.addEventListener("click", () => {
        pushHistory();
        const newTask = { id: generateId(), text: "新規タスク", completed: false, children: [] };
        taskTree.push(newTask);
        renderTree();
        saveFileData();
        renderActiveMindmap(newTask.id);
    });
}

function setViewMode(mode) {
    currentViewMode = mode;
    collectTreeData();

    const mainEl = document.getElementById("mainContent");
    const fullMindmapContainer = document.getElementById("mindmapContainer");
    const btnList = document.getElementById("btnViewList");
    const btnMap = document.getElementById("btnViewMindmap");

    const activeBtnClass = "px-2 py-0.5 rounded-md font-semibold text-indigo-700 bg-white shadow-xs transition flex items-center space-x-1";
    const inactiveBtnClass = "px-2 py-0.5 rounded-md font-medium text-slate-600 hover:text-indigo-600 transition flex items-center space-x-1";
    
    if (btnList) btnList.className = mode === "list" ? activeBtnClass : inactiveBtnClass;
    if (btnMap) btnMap.className = mode === "mindmap" ? activeBtnClass : inactiveBtnClass;

    if (mode === "list") {
        fullMindmapContainer?.classList.add("hidden");
    } else if (mode === "mindmap") {
        fullMindmapContainer?.classList.remove("hidden");
        setTimeout(() => {
            renderFullMindmap();
        }, 50);
    }
}

function renderActiveMindmap(highlightTaskId = null) {
    if (currentViewMode !== "mindmap") return;
    const svg = document.getElementById("markmapSvg");
    if (!svg || !window.markmap) return;
    
    collectTreeData();
    let md = `# ${currentFileName || "タスク一覧"}\n`;
    
    function buildMd(tasks) {
        let res = "";
        tasks.forEach(t => {
            if (t.text && t.text.trim()) {
                const chk = t.completed ? "[x] " : "";
                res += `- ${chk}${t.text}\n`;
                if (t.children && t.children.length > 0) {
                    const childMd = buildMd(t.children);
                    res += childMd.split("\n").map(l => l ? "  " + l : "").join("\n") + "\n";
                }
            }
        });
        return res;
    }
    
    const treeMd = buildMd(taskTree);
    if (!treeMd.trim()) {
        md += "- タスクがありません\n";
    } else {
        md += treeMd;
    }

    try {
        const { Transformer, Markmap } = window.markmap;
        const transformer = new Transformer();
        const { root } = transformer.transform(md);
        
        svg.innerHTML = "";
        const isMobile = window.innerWidth < 768;
        setupMindmapDirectTouchToolbar(svg);
        const mm = Markmap.create(svg, { 
            duration: 200, 
            autoFit: true,
            spacingHorizontal: isMobile ? 60 : 80,
            spacingVertical: isMobile ? 8 : 12,
            paddingX: isMobile ? 40 : 60
        }, root);
        
        setTimeout(() => {
            try { mm.fit(); } catch(e) {}
        }, 150);
    } catch(e) {
        console.error("Markmap render error:", e);
    }
}

function renderFullMindmap(focusTaskId = null) {
    const svgEl = document.getElementById("fullMindmapSvg");
    if (!svgEl) return;
    fullMarkmapInstance = renderMindmapCore(svgEl, fullMarkmapInstance, focusTaskId);
}

// マインドマップ共通描画コアエンジン
function renderMindmapCore(svgEl, instanceRef, focusTaskId = null) {
    let md = `# <span class="font-bold text-indigo-700">${currentFileName || "タスク一覧"}</span>\n`;
    
    function buildMd(items, depth = 0) {
        items.forEach(item => {
            if (!item.text && item.text !== "") return;
            const indent = "  ".repeat(depth);
            const safeText = (item.text || "タスク名を入力").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            const checkedAttr = item.completed ? "checked" : "";
            
            let classes = ["mm-text", "outline-none", "px-1", "rounded", "hover:ring-1", "hover:ring-indigo-300", "focus:ring-2", "focus:ring-indigo-500", "focus:bg-white"];
            if (item.completed) {
                classes.push("line-through", "text-slate-400");
            } else {
                classes.push("font-medium");
                if (item.isRed) classes.push("text-red-600");
                else if (item.url) classes.push("text-blue-600");
                else classes.push("text-slate-800");
            }
            if (item.isBold) classes.push("font-bold");
            if (item.isUnderline) classes.push("underline");
            
            const classStr = classes.join(" ");

            let linkBtn = "";
            if (item.url) {
                linkBtn = `<a href="${item.url}" target="_blank" class="mm-link-btn text-blue-500 hover:text-blue-700 ml-1 p-0.5" title="${item.url}" onclick="event.stopPropagation();"><i class="fa-solid fa-link text-[10px]"></i></a>`;
            }

            const htmlNode = `<span class="mm-node-box inline-flex items-center space-x-1.5 px-2 py-1 rounded-lg bg-white/90 shadow-xs hover:shadow-md transition-all group border border-slate-200/80 hover:border-indigo-400 cursor-grab active:cursor-grabbing" data-id="${item.id}" draggable="true"><input type="checkbox" class="mm-checkbox w-3.5 h-3.5 cursor-pointer accent-indigo-600 rounded" data-id="${item.id}" ${checkedAttr}><span class="${classStr}" contenteditable="true" data-id="${item.id}" spellcheck="false">${safeText}</span>${linkBtn}<button class="mm-del-btn opacity-0 group-hover:opacity-100 hover:text-rose-600 text-slate-400 p-0.5 ml-1 transition cursor-pointer rounded hover:bg-rose-50" data-id="${item.id}" title="このタスクを削除"><i class="fa-solid fa-trash-can text-[10px]"></i></button></span>`;

            md += `${indent}- ${htmlNode}\n`;
            if (item.children && item.children.length > 0) {
                buildMd(item.children, depth + 1);
            }
        });
    }
    buildMd(taskTree);

    if (window.markmap && window.markmap.Transformer && window.markmap.Markmap) {
        try {
            const transformer = new window.markmap.Transformer();
            const { root } = transformer.transform(md);

            if (instanceRef) {
                instanceRef.setData(root);
            } else {
                svgEl.innerHTML = "";
                instanceRef = window.markmap.Markmap.create(svgEl, {
                    duration: 0, // スライドアニメーションなし（即時反映）
                    nodeMinHeight: 26,
                    spacingVertical: 14,
                    spacingHorizontal: 80,
                    paddingX: 12,
                    autoFit: true
                }, root);
            }

            setTimeout(() => {
                bindDirectNodeEvents(svgEl, focusTaskId);
            }, 50);

        } catch (e) {
            console.error("Markmap error:", e);
        }
    }
    return instanceRef;
}

// 🎯 ノード自体のドラッグ＆ドロップ（並列 / 子タスク配置）
let mmDraggedTaskId = null;
let currentDropMode = null; // "child" | "above" | "below"

function bindDirectNodeEvents(svgContainer, focusTaskId = null) {
    const nodeBoxes = svgContainer.querySelectorAll(".mm-node-box");
    nodeBoxes.forEach(box => {
        const taskId = box.dataset.id;

        box.addEventListener("mousedown", (e) => {
            e.stopPropagation();
            if (e.target.closest(".mm-text") || e.target.closest(".mm-del-btn") || e.target.closest(".mm-checkbox") || e.target.closest("a")) {
                box.draggable = false;
            } else {
                box.draggable = true;
            }
        });

        box.addEventListener("mouseup", () => {
            box.draggable = true;
        });

        box.addEventListener("dragstart", (e) => {
            e.stopPropagation();
            mmDraggedTaskId = taskId;
            box.style.opacity = "0.35";
            e.dataTransfer.setData("text/plain", taskId);
            e.dataTransfer.effectAllowed = "move";
        });

        box.addEventListener("dragend", (e) => {
            e.stopPropagation();
            box.style.opacity = "1";
            mmDraggedTaskId = null;
            currentDropMode = null;
            svgContainer.querySelectorAll(".mm-node-box").forEach(b => {
                b.classList.remove("mm-drop-as-child", "mm-drop-as-sibling-above", "mm-drop-as-sibling-below");
            });
        });

        box.addEventListener("dragover", (e) => {
            if (!mmDraggedTaskId || mmDraggedTaskId === taskId) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = "move";

            const rect = box.getBoundingClientRect();
            const relY = (e.clientY - rect.top) / rect.height;

            box.classList.remove("mm-drop-as-child", "mm-drop-as-sibling-above", "mm-drop-as-sibling-below");

            if (relY < 0.25) {
                currentDropMode = "above";
                box.classList.add("mm-drop-as-sibling-above");
            } else if (relY > 0.75) {
                currentDropMode = "below";
                box.classList.add("mm-drop-as-sibling-below");
            } else {
                currentDropMode = "child";
                box.classList.add("mm-drop-as-child");
            }
        });

        box.addEventListener("dragleave", (e) => {
            e.stopPropagation();
            box.classList.remove("mm-drop-as-child", "mm-drop-as-sibling-above", "mm-drop-as-sibling-below");
        });

        box.addEventListener("drop", (e) => {
            e.preventDefault();
            e.stopPropagation();
            box.classList.remove("mm-drop-as-child", "mm-drop-as-sibling-above", "mm-drop-as-sibling-below");
            if (!mmDraggedTaskId || mmDraggedTaskId === taskId) return;

            pushHistory();
            const movedTask = removeTaskById(mmDraggedTaskId);
            if (!movedTask) return;

            if (currentDropMode === "child") {
                const targetTask = findTaskById(taskId);
                if (targetTask) {
                    if (!targetTask.children) targetTask.children = [];
                    targetTask.children.push(movedTask);
                    showToast("子タスクとして配置しました", "success");
                }
            } else if (currentDropMode === "above") {
                function insertAbove(items) {
                    for (let i = 0; i < items.length; i++) {
                        if (items[i].id === taskId) {
                            items.splice(i, 0, movedTask);
                            return true;
                        }
                        if (items[i].children && insertAbove(items[i].children)) return true;
                    }
                    return false;
                }
                insertAbove(taskTree);
                showToast("並列タスク（上）として配置しました", "success");
            } else if (currentDropMode === "below") {
                function insertBelow(items) {
                    for (let i = 0; i < items.length; i++) {
                        if (items[i].id === taskId) {
                            items.splice(i + 1, 0, movedTask);
                            return true;
                        }
                        if (items[i].children && insertBelow(items[i].children)) return true;
                    }
                    return false;
                }
                insertBelow(taskTree);
                showToast("並列タスク（下）として配置しました", "success");
            }

            renderTree();
            saveFileData();
            renderActiveMindmap(movedTask.id);
            mmDraggedTaskId = null;
            currentDropMode = null;
        });
    });

    // 2. テキスト直接入力 & ショートカット
    const textEls = svgContainer.querySelectorAll(".mm-text");
    textEls.forEach(el => {
        const taskId = el.dataset.id;
        const task = findTaskById(taskId);
        if (!task) return;

        let isNodeComposing = false;

        el.addEventListener("mousedown", (e) => e.stopPropagation());
        el.addEventListener("pointerdown", (e) => e.stopPropagation());
        el.addEventListener("click", (e) => {
            e.stopPropagation();
            el.focus();
        });

        if (focusTaskId && taskId === focusTaskId) {
            el.focus();
            const range = document.createRange();
            range.selectNodeContents(el);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
        }

        el.addEventListener("compositionstart", () => {
            isNodeComposing = true;
        });
        
        el.addEventListener("compositionend", () => {
            isNodeComposing = false;
            syncText();
        });

        function syncText() {
            let newText = el.textContent.trim();
            const urlMatch = newText.match(/(https?:\/\/[^\s]+)/);
            if (urlMatch) {
                task.url = urlMatch[1];
                newText = newText.replace(urlMatch[1], "").trim();
                el.textContent = newText;
            }
            task.text = newText;
            saveFileData();
            const treeInput = document.querySelector(`.task-item[data-id="${taskId}"] .task-input`);
            if (treeInput) {
                treeInput.value = newText;
                updateTaskInputStyles(treeInput, task);
            }
        }

        el.addEventListener("input", () => {
            if (!isNodeComposing) {
                syncText();
            }
        });

        el.addEventListener("keydown", (e) => {
            if (isNodeComposing || e.isComposing) return;

            // Shift+B: 太字
            if (e.shiftKey && e.key.toLowerCase() === "b") {
                e.preventDefault();
                pushHistory();
                task.isBold = !task.isBold;
                renderTree();
                saveFileData();
                renderActiveMindmap(taskId);
                showToast(task.isBold ? "太字を適用しました" : "太字を解除しました", "info");
                return;
            }
            // Shift+U: 下線
            if (e.shiftKey && e.key.toLowerCase() === "u") {
                e.preventDefault();
                pushHistory();
                task.isUnderline = !task.isUnderline;
                renderTree();
                saveFileData();
                renderActiveMindmap(taskId);
                showToast(task.isUnderline ? "下線を適用しました" : "下線を解除しました", "info");
                return;
            }
            // Shift+R: 赤文字
            if (e.shiftKey && e.key.toLowerCase() === "r") {
                e.preventDefault();
                pushHistory();
                task.isRed = !task.isRed;
                renderTree();
                saveFileData();
                renderActiveMindmap(taskId);
                showToast(task.isRed ? "赤文字を適用しました" : "赤文字を解除しました", "info");
                return;
            }

            if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (!el.textContent.trim()) return; // 空の場合は連続追加しない
                pushHistory();
                const newTask = { id: generateId(), text: "", completed: false, children: [] };
                
                function insertSibling(items) {
                    for (let i = 0; i < items.length; i++) {
                        if (items[i].id === taskId) {
                            items.splice(i + 1, 0, newTask);
                            return true;
                        }
                        if (items[i].children && insertSibling(items[i].children)) return true;
                    }
                    return false;
                }
                insertSibling(taskTree);
                renderTree();
                saveFileData();
                renderActiveMindmap(newTask.id);

            } else if (e.key === "Tab") {
                e.preventDefault();
                pushHistory();
                if (!task.children) task.children = [];
                const newChild = { id: generateId(), text: "", completed: false, children: [] };
                task.children.push(newChild);
                renderTree();
                saveFileData();
                renderActiveMindmap(newChild.id);

            } else if (e.key === "Backspace" && el.textContent.trim() === "") {
                e.preventDefault();
                pushHistory();
                deleteTask(taskId);
                renderActiveMindmap();
            }
        });

        el.addEventListener("blur", () => {
            let text = el.textContent.trim();
            if (text === "") {
                el.textContent = task.text || "タスク";
                return;
            }
            
            const urlMatch = text.match(/(https?:\/\/[^\s]+)/);
            if (urlMatch) {
                task.url = urlMatch[1];
                text = text.replace(urlMatch[1], "").trim();
                el.textContent = text;
            }
            
            task.text = text;
            saveFileData();
            renderTree();
            renderActiveMindmap();
        });
    });

    // 3. 🗑️ 右側のゴミ箱ボタン
    const delBtns = svgContainer.querySelectorAll(".mm-del-btn");
    delBtns.forEach(btn => {
        btn.addEventListener("mousedown", (e) => e.stopPropagation());
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            const taskId = btn.dataset.id;
            pushHistory();
            deleteTask(taskId);
            renderActiveMindmap();
            showToast("タスクを削除しました", "info");
        });
    });

    // 4. ☑️ チェックボックス
    const checkEls = svgContainer.querySelectorAll(".mm-checkbox");
    checkEls.forEach(chk => {
        chk.addEventListener("mousedown", (e) => e.stopPropagation());
        chk.addEventListener("click", (e) => e.stopPropagation());
        chk.addEventListener("change", (e) => {
            e.stopPropagation();
            const taskId = chk.dataset.id;
            const task = findTaskById(taskId);
            if (task) {
                task.completed = chk.checked;
                if (task.completed) triggerConfetti();
                renderTree();
                saveFileData();
                renderActiveMindmap();
            }
        });
    });
}

// --- 💡 AI壁打ち・ブレスト ---
function setupBrainstormEvents() {
    const btn = document.getElementById("btnBrainstorm");
    if (btn) btn.addEventListener("click", openBrainstormModal);
    
    document.getElementById("btnCloseBrainstorm")?.addEventListener("click", () => {
        document.getElementById("brainstormModal")?.classList.add("hidden");
    });
    document.getElementById("btnAddAllBrainstormIdeas")?.addEventListener("click", addAllBrainstormIdeas);
}

async function openBrainstormModal() {
    collectTreeData();
    let target = selectedTaskId ? findTaskById(selectedTaskId) : taskTree[0];
    if (!target || !target.text) {
        showToast("対象のタスクを選択してください", "info");
        return;
    }

    currentBrainstormTaskId = target.id;
    const titleEl = document.getElementById("brainstormTargetTitle");
    if (titleEl) titleEl.textContent = `対象タスク: 『${target.text}』`;
    const container = document.getElementById("brainstormIdeasContainer");
    if (container) container.innerHTML = '<div class="text-center py-4 text-xs text-slate-400">AIが壁打ちアイデアを生成中...</div>';
    document.getElementById("brainstormModal")?.classList.remove("hidden");

    try {
        const ideas = await TaskAI.brainstorm(target.text);
        currentBrainstormIdeas = ideas || [];
        if (container) {
            container.innerHTML = "";
            currentBrainstormIdeas.forEach((idea) => {
                const card = document.createElement("div");
                card.className = "p-2.5 bg-amber-50/60 border border-amber-200/80 rounded-xl text-xs text-amber-950 font-medium leading-relaxed";
                card.textContent = idea;
                container.appendChild(card);
            });
        }
    } catch (e) {
        if (container) container.innerHTML = '<div class="text-center py-4 text-xs text-rose-500">アイデアの生成に失敗しました</div>';
    }
}

function addAllBrainstormIdeas() {
    if (!currentBrainstormTaskId || currentBrainstormIdeas.length === 0) return;
    const task = findTaskById(currentBrainstormTaskId);
    if (task) {
        if (!task.children) task.children = [];
        currentBrainstormIdeas.forEach(idea => {
            task.children.push({ id: generateId(), text: idea, completed: false, children: [] });
        });
        renderTree();
        saveFileData();
        document.getElementById("brainstormModal")?.classList.add("hidden");
        showToast("アイデアをサブタスクに追加しました！", "success");
        triggerConfetti();
    }
}

// --- ⚙️ 設定モーダル (Gemini APIキー管理) ---
function setupSettingsEvents() {
    document.getElementById("btnSettings")?.addEventListener("click", openSettingsModal);
    document.getElementById("btnCloseSettings")?.addEventListener("click", closeSettingsModal);
    document.getElementById("btnCancelSettings")?.addEventListener("click", closeSettingsModal);
    document.getElementById("btnSaveSettings")?.addEventListener("click", saveSettings);
    checkApiKeyStatus();
}

async function checkApiKeyStatus() {
    try {
        const data = await TaskStorage.getConfig();
        const statusEl = document.getElementById("apiKeyStatus");
        if (!statusEl) return;
        if (data.has_key) {
            statusEl.textContent = `設定済 (${data.masked_key})`;
            statusEl.className = "text-[11px] text-emerald-600 font-medium";
        } else {
            statusEl.textContent = "未設定（Gemini無料キー推奨）";
            statusEl.className = "text-[11px] text-amber-600 font-medium";
        }
    } catch (e) {}
}

function openSettingsModal() {
    document.getElementById("settingsModal")?.classList.remove("hidden");
    checkApiKeyStatus();
}

function closeSettingsModal() {
    document.getElementById("settingsModal")?.classList.add("hidden");
    const input = document.getElementById("geminiApiKeyInput");
    if (input) input.value = "";
}

async function saveSettings() {
    const key = document.getElementById("geminiApiKeyInput")?.value.trim();
    if (!key) {
        showToast("APIキーを入力してください", "error");
        return;
    }

    try {
        await TaskStorage.saveConfig({ gemini_api_key: key });
        showToast("Gemini APIキーを保存しました！AIの精度が最大化されました", "success");
        closeSettingsModal();
        checkApiKeyStatus();
    } catch (e) {
        showToast("設定の保存に失敗しました", "error");
    }
}

// --- 🎧 集中アンビエントBGM ---
const AMBIENT_SOUND_URLS = {
    rain: "https://actions.google.com/sounds/v1/weather/rain_heavy.ogg",
    fire: "https://actions.google.com/sounds/v1/ambiences/fireplace.ogg",
    cafe: "https://actions.google.com/sounds/v1/ambiences/coffee_shop.ogg"
};

function playAmbientSound(type) {
    if (ambientAudioEl) {
        ambientAudioEl.pause();
        ambientAudioEl = null;
    }

    currentBgmType = type;
    const btn = document.getElementById("btnBgm");

    if (type === "none") {
        if (btn) btn.className = "p-1.5 text-slate-500 hover:text-purple-600 hover:bg-purple-50 rounded-md transition text-xs";
        showToast("BGMを停止しました", "info");
        return;
    }

    const soundUrl = AMBIENT_SOUND_URLS[type];
    if (!soundUrl) return;

    ambientAudioEl = new Audio(soundUrl);
    ambientAudioEl.loop = true;
    ambientAudioEl.volume = 0.35;
    ambientAudioEl.play().catch(() => {
        showToast("音声再生がブロックされました。画面をクリックしてください", "info");
    });

    if (btn) btn.className = "p-1.5 text-purple-600 bg-purple-100/80 rounded-md transition text-xs ring-2 ring-purple-400";
    showToast(`🎧 アンビエントBGM再生中: ${type === "rain" ? '🌧️ 雨の音' : (type === 'fire' ? '🔥 焚き火' : '☕ カフェ')}`, "success");
}

// --- 🎯 シングル・フォーカスモード ---
function setupFocusModeEvents() {
    document.getElementById("btnCloseFocus")?.addEventListener("click", closeFocusMode);
    document.getElementById("btnTogglePomodoro")?.addEventListener("click", togglePomodoro);
    document.getElementById("btnResetPomodoro")?.addEventListener("click", resetPomodoro);
    document.getElementById("btnCompleteFocusTask")?.addEventListener("click", completeCurrentFocusTask);
}

function openFocusMode() {
    collectTreeData();
    let target = selectedTaskId ? findTaskById(selectedTaskId) : findFirstIncompleteTask(taskTree);

    if (!target) {
        showToast("集中する未完了タスクがありません", "info");
        return;
    }

    currentFocusTaskId = target.id;
    const txtEl = document.getElementById("focusTaskText");
    if (txtEl) txtEl.textContent = target.text || "（無題タスク）";
    document.getElementById("focusOverlay")?.classList.remove("hidden");
    resetPomodoro();
}

function closeFocusMode() {
    document.getElementById("focusOverlay")?.classList.add("hidden");
    if (pomodoroInterval) {
        clearInterval(pomodoroInterval);
        pomodoroInterval = null;
        isPomodoroRunning = false;
    }
}

function togglePomodoro() {
    const btn = document.getElementById("btnTogglePomodoro");
    const btnText = document.getElementById("pomodoroBtnText");
    const icon = btn?.querySelector("i");

    if (isPomodoroRunning) {
        clearInterval(pomodoroInterval);
        isPomodoroRunning = false;
        if (btnText) btnText.textContent = "再開";
        if (icon) icon.className = "fa-solid fa-play";
        if (btn) btn.className = "px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl text-xs shadow-lg shadow-indigo-600/30 transition flex items-center space-x-1.5";
    } else {
        isPomodoroRunning = true;
        if (btnText) btnText.textContent = "一時停止";
        if (icon) icon.className = "fa-solid fa-pause";
        if (btn) btn.className = "px-5 py-2 bg-amber-600 hover:bg-amber-500 text-white font-bold rounded-xl text-xs shadow-lg shadow-amber-600/30 transition flex items-center space-x-1.5";
        
        pomodoroInterval = setInterval(() => {
            if (pomodoroRemaining > 0) {
                pomodoroRemaining--;
                updatePomodoroDisplay();
            } else {
                clearInterval(pomodoroInterval);
                isPomodoroRunning = false;
                triggerConfetti();
                showToast("🎉 25分のポモドーロ集中タイム終了！休憩しましょう", "success");
            }
        }, 1000);
    }
}

function resetPomodoro() {
    if (pomodoroInterval) clearInterval(pomodoroInterval);
    isPomodoroRunning = false;
    pomodoroRemaining = 25 * 60;
    updatePomodoroDisplay();
    const btnText = document.getElementById("pomodoroBtnText");
    if (btnText) btnText.textContent = "集中スタート";
    const btn = document.getElementById("btnTogglePomodoro");
    if (btn) {
        const icon = btn.querySelector("i");
        if (icon) icon.className = "fa-solid fa-play";
        btn.className = "px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl text-xs shadow-lg shadow-indigo-600/30 transition flex items-center space-x-1.5";
    }
}

function updatePomodoroDisplay() {
    const m = Math.floor(pomodoroRemaining / 60).toString().padStart(2, '0');
    const s = (pomodoroRemaining % 60).toString().padStart(2, '0');
    const timerEl = document.getElementById("pomodoroTimer");
    if (timerEl) timerEl.textContent = `${m}:${s}`;
}

function completeCurrentFocusTask() {
    if (!currentFocusTaskId) return;
    const task = findTaskById(currentFocusTaskId);
    if (task) {
        task.completed = true;
        triggerConfetti();
        renderTree();
        saveFileData();
    }
    
    const nextTask = findFirstIncompleteTask(taskTree);
    if (nextTask) {
        currentFocusTaskId = nextTask.id;
        const txtEl = document.getElementById("focusTaskText");
        if (txtEl) txtEl.textContent = nextTask.text || "（無題タスク）";
        resetPomodoro();
        showToast("ナイス完了！次のタスクへ進みます", "success");
    } else {
        closeFocusMode();
        showToast("🎉 おめでとうございます！すべてのタスクが完了しました！", "success");
    }
}

function findFirstIncompleteTask(items) {
    for (let item of items) {
        if (!item.completed && item.text && item.text.trim()) return item;
        if (item.children && item.children.length > 0) {
            const found = findFirstIncompleteTask(item.children);
            if (found) return found;
        }
    }
    return null;
}

// --- 📢 Slack/Teamsチャット投稿文 ---
function openChatShareModal() {
    collectTreeData();
    let total = 0;
    let completedCount = 0;
    let completedList = [];
    let activeList = [];

    function traverse(items, depth = 0) {
        items.forEach(t => {
            if (!t.text || !t.text.trim()) return;
            total++;
            const indent = "  ".repeat(depth);
            if (t.completed) {
                completedCount++;
                completedList.push(`${indent}✅ ${t.text}`);
            } else {
                activeList.push(`${indent}⬜ ${t.text}`);
            }
            if (t.children && t.children.length > 0) {
                traverse(t.children, depth + 1);
            }
        });
    }
    traverse(taskTree);

    const nowStr = new Date().toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric', weekday: 'short' });
    let text = `【タスク進捗報告】 ${currentFileName} (${nowStr})\n`;
    text += `進捗率: ${total > 0 ? Math.round((completedCount / total) * 100) : 0}% (${completedCount}/${total} 完了)\n\n`;

    if (completedList.length > 0) {
        text += `■ 本日の完了タスク\n${completedList.join('\n')}\n\n`;
    }
    if (activeList.length > 0) {
        text += `■ 進行中 / ネクストアクション\n${activeList.join('\n')}\n\n`;
    }
    text += `──────────────\nTaskFlowより共有`;

    const txtArea = document.getElementById("chatShareText");
    if (txtArea) txtArea.value = text;
    document.getElementById("chatShareModal")?.classList.remove("hidden");
}

function copyChatShareText() {
    const txt = document.getElementById("chatShareText")?.value;
    if (txt && navigator.clipboard) {
        navigator.clipboard.writeText(txt);
        showToast("📋 チャット用テキストをコピーしました！Slack/Teamsに貼り付けできます", "success");
    }
    document.getElementById("chatShareModal")?.classList.add("hidden");
}

// --- 📊 AI日報生成 ---
async function generateDailyReport() {
    collectTreeData();
    showToast("AIが本日の日報を自動生成中...", "info");
    
    try {
        const report = await TaskAI.dailyReport(taskTree, currentFileName);
        if (report) {
            const txtEl = document.getElementById("dailyReportText");
            if (txtEl) txtEl.value = report;
            document.getElementById("dailyReportModal")?.classList.remove("hidden");
            showToast("AI日報を生成しました！", "success");
        }
    } catch (e) {
        showToast("日報生成に失敗しました", "error");
    }
}

function copyDailyReportText() {
    const txt = document.getElementById("dailyReportText")?.value;
    if (txt && navigator.clipboard) {
        navigator.clipboard.writeText(txt);
        showToast("📋 日報をクリップボードにコピーしました！", "success");
    }
    document.getElementById("dailyReportModal")?.classList.add("hidden");
}

// --- ⚡ 優先度仕分け ---
async function runPrioritySort() {
    collectTreeData();
    showToast("AIがタスクの優先度を仕分け中...", "info");
    
    try {
        const data = await TaskAI.prioritySort(taskTree);
        if (data.sorted_tasks && data.sorted_tasks.length > 0) {
            pushHistory();
            taskTree = data.sorted_tasks.map(txt => ({
                id: generateId(),
                text: txt,
                completed: false,
                children: []
            }));
            renderTree();
            saveFileData();
            showToast("⚡ 優先度（緊急度×重要度）で並び替えました！", "success");
            triggerConfetti();
        }
    } catch (e) {
        showToast("優先度仕分けに失敗しました", "error");
    }
}

// --- 🎙️ 音声入力 ---
function startVoiceRecognition() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
        showToast("お使いのブラウザは音声認識に対応していません", "error");
        return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = 'ja-JP';
    recognition.interimResults = false;

    showToast("🎙️ お話しください（タスクを自動追加します）...", "info");

    recognition.onresult = (event) => {
        const transcript = event.results[0][0].transcript;
        if (transcript && transcript.trim()) {
            pushHistory();
            const newTask = {
                id: generateId(),
                text: transcript.trim(),
                completed: false,
                children: []
            };
            if (selectedTaskId) {
                insertNewTaskAfter(selectedTaskId);
                const item = findTaskById(selectedTaskId);
                if (item) item.text = transcript.trim();
            } else {
                taskTree.push(newTask);
            }
            renderTree();
            saveFileData();
            showToast(`🎙️ 音声認識: 『${transcript}』を追加しました！`, "success");
            triggerConfetti();
        }
    };

    recognition.onerror = (event) => {
        showToast(`音声認識エラー: ${event.error}`, "error");
    };

    recognition.start();
}

// --- API連携 ---
async function loadFilesList() {
    try {
        const data = await TaskStorage.listFiles();
        const selector = document.getElementById("fileSelector");
        if (!selector) return;
        selector.innerHTML = "";
        
        data.files.forEach(file => {
            const opt = document.createElement("option");
            opt.value = file;
            opt.textContent = file;
            selector.appendChild(opt);
        });
        
        if (data.files.length > 0) {
            currentFileName = data.files[0];
            selector.value = currentFileName;
            loadFileData(currentFileName);
        }
    } catch (e) {
        showToast("ファイル一覧の取得に失敗しました", "error");
    }
}

async function loadFileData(name) {
    try {
        const data = await TaskStorage.getFile(name);
        currentFileName = data.name;
        const titleEl = document.getElementById("currentTitle");
        if (titleEl) titleEl.textContent = data.name;
        const selector = document.getElementById("fileSelector");
        if (selector) selector.value = data.name;
        
        if (Array.isArray(data.data)) {
            taskTree = data.data;
            snoozedTasks = [];
        } else if (data.data && typeof data.data === "object") {
            taskTree = data.data.tasks || [];
            snoozedTasks = data.data.snoozed || [];
        } else {
            taskTree = [{ id: generateId(), text: "", completed: false, children: [] }];
            snoozedTasks = [];
        }

        if (taskTree.length === 0) {
            taskTree = [{ id: generateId(), text: "", completed: false, children: [] }];
        }
        
        cleanExpiredSnoozedTasks();
        renderTree();
        renderSnoozedTasks();
        
        historyStack = [JSON.stringify({ tasks: taskTree, snoozed: snoozedTasks })];
        redoStack = [];
    } catch (e) {
        showToast("データの読み込みに失敗しました", "error");
    }
}

async function saveFileData(showNotification = false, recordHistory = true) {
    collectTreeData();
    if (recordHistory) {
        pushHistory();
    }

    const payload = {
        name: currentFileName,
        data: {
            tasks: taskTree,
            snoozed: snoozedTasks
        }
    };
    
    try {
        await TaskStorage.saveFile(payload.name, payload.data);
        if (showNotification) {
            showToast("保存しました！", "success");
            const status = document.getElementById("saveStatus");
            if (status) {
                status.style.opacity = "1";
                setTimeout(() => status.style.opacity = "0", 2500);
            }
        }
    } catch (e) {
        showToast("保存に失敗しました", "error");
    }
}

// --- 新規ファイル・全クリア・完了タスク削除 ---
async function createNewFile() {
    const name = await showCustomPrompt("新しいタスクリスト", "リストの名前を入力してください");
    if (!name || !name.trim()) return;
    
    try {
        await TaskStorage.createFile(name.trim());
        await loadFilesList();
        const selector = document.getElementById("fileSelector");
        if (selector) selector.value = name.trim();
        loadFileData(name.trim());
        showToast(`リスト「${name.trim()}」を作成しました`, "success");
    } catch (e) {
        showToast("作成に失敗しました", "error");
    }
}

async function deleteCompletedTasks() {
    pushHistory();
    function removeCompleted(items) {
        for (let i = items.length - 1; i >= 0; i--) {
            if (items[i].completed) {
                items.splice(i, 1);
            } else if (items[i].children && items[i].children.length > 0) {
                removeCompleted(items[i].children);
            }
        }
    }
    removeCompleted(taskTree);
    if (taskTree.length === 0) {
        taskTree = [{ id: generateId(), text: "", completed: false, children: [] }];
    }
    clearRowSelection();
    renderTree();
    renderActiveMindmap();
    saveFileData();
    showToast("完了済みタスクを削除しました", "info");
}

async function clearAllTasks() {
    const confirmed = await showCustomConfirm(
        "タスクの一括全消去",
        `現在のリスト「${currentFileName}」のタスクをすべて消去して、真っ新にしますか？\n（※Ctrl+Zでいつでも元に戻せます）`
    );
    if (confirmed) {
        pushHistory();
        taskTree = [{ id: generateId(), text: "", completed: false, children: [] }];
        clearRowSelection();
        renderTree();
        renderActiveMindmap();
        saveFileData();
        focusTaskInput(taskTree[0].id);
        showToast("タスクを全消去しました（真っ新な状態です）", "info");
    }
}

// --- 共有リンク発行 ---
async function copyShareLink() {
    collectTreeData();
    try {
        const md = await TaskStorage.exportAsMarkdown(currentFileName);
        if (navigator.clipboard) {
            await navigator.clipboard.writeText(md);
        }
        showToast("📋 タスク一覧をクリップボードにコピーしました！", "success");
        triggerConfetti();
    } catch (e) {
        showToast("共有に失敗しました", "error");
    }
}

async function openStorageFolder() {
    // サーバーレスモード: データはブラウザ内 IndexedDB に保存
    // Tauri版ではネイティブ API で開く
    if (window.__TAURI__) {
        try {
            await window.__TAURI__.shell.open(".");
        } catch (e) {
            showToast("フォルダを開けませんでした", "error");
        }
    } else {
        showToast("データはブラウザのローカルストレージに保存されています", "info");
    }
}

// --- ツリー描画 ---
function renderTree() {
    const container = document.getElementById("treeContainer");
    if (!container) return;
    container.innerHTML = "";
    taskTree.forEach((item, index) => {
        container.appendChild(createTaskElement(item, null, index));
    });

    // 最下部「+ タスクを追加」ボタン
    const addBtnRow = document.createElement("div");
    addBtnRow.className = "mt-3 pt-1 flex items-center";
    addBtnRow.innerHTML = `
        <button id="btnAddNewRootTask" class="flex items-center space-x-1.5 px-2.5 py-1 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg text-xs font-semibold transition group">
            <div class="w-5 h-5 rounded-full bg-slate-100 group-hover:bg-indigo-100 flex items-center justify-center text-slate-400 group-hover:text-indigo-600 transition">
                <i class="fa-solid fa-plus text-[10px]"></i>
            </div>
            <span>タスクを追加</span>
        </button>
    `;
    addBtnRow.querySelector("button")?.addEventListener("click", () => {
        pushHistory();
        const newTask = { id: generateId(), text: "", completed: false, children: [] };
        taskTree.push(newTask);
        renderTree();
        focusTaskInput(newTask.id);
        saveFileData();
    });
    container.appendChild(addBtnRow);
}

function updateTaskInputStyles(input, task) {
    let styles = `task-input font-medium ${task.completed ? "completed" : ""} `;
    if (task.completed) {
        styles += "text-slate-400 ";
    } else {
        if (task.isRed) styles += "text-red-600 ";
        else if (task.url) styles += "text-blue-600 ";
        else styles += "text-slate-700 ";
    }
    if (task.isBold) styles += "font-bold ";
    if (task.isUnderline) styles += "underline ";
    input.className = styles;
}

function createTaskElement(task, parent, index) {
    const hasChildren = task.children && task.children.length > 0;
    const isCollapsed = !!task.collapsed;

    // 検索フィルタリングの判定
    let isSelfMatch = false;
    let hasMatchingDescendant = false;

    function checkMatches(t) {
        if (!currentSearchQuery) return true;
        const text = (t.text || "").toLowerCase();
        if (text.includes(currentSearchQuery)) return true;
        if (t.children && t.children.length > 0) {
            return t.children.some(checkMatches);
        }
        return false;
    }

    if (currentSearchQuery) {
        const selfText = (task.text || "").toLowerCase();
        isSelfMatch = selfText.includes(currentSearchQuery);
        hasMatchingDescendant = hasChildren && task.children.some(checkMatches);
        if (!isSelfMatch && !hasMatchingDescendant) {
            const empty = document.createElement("div");
            empty.className = "hidden";
            return empty;
        }
    }

    const wrapper = document.createElement("div");
    wrapper.className = "task-row-wrapper flex flex-col";
    if (parent === null && index > 0) {
        wrapper.className += " mt-3 pt-2 border-t border-slate-200/60";
    }
    wrapper.dataset.id = task.id;

    // Swipe backgrounds for mobile
    const compBg = document.createElement("div");
    compBg.className = "swipe-bg-complete";
    compBg.innerHTML = '<i class="fa-solid fa-check mr-2"></i><span>完了</span>';
    const delBg = document.createElement("div");
    delBg.className = "swipe-bg-delete";
    delBg.innerHTML = '<span>削除</span><i class="fa-solid fa-trash-can ml-2"></i>';
    wrapper.appendChild(compBg);
    wrapper.appendChild(delBg);

    const row = document.createElement("div");
    row.className = `task-item flex items-center space-x-1.5 py-0.5 px-1.5 rounded hover:bg-slate-100/90 group relative cursor-grab active:cursor-grabbing ${selectedTaskIds.has(task.id) ? 'selected-row' : ''} ${isSelfMatch && currentSearchQuery ? 'bg-amber-50/80 ring-1 ring-amber-300' : ''}`;
    row.dataset.id = task.id;
    row.draggable = true;

    row.addEventListener("click", (e) => {
        if (e.target.tagName !== "INPUT" && !e.target.closest("button") && !e.target.closest("a")) {
            selectRow(task.id, e.ctrlKey || e.metaKey || e.shiftKey);
        }
    });

    const handle = document.createElement("div");
    handle.className = "drag-handle text-slate-300 group-hover:text-slate-500 cursor-grab active:cursor-grabbing p-0.5 select-none text-xs flex items-center";
    handle.innerHTML = '<i class="fa-solid fa-grip-vertical text-[10px]"></i>';
    setupDragEvents(handle, row, task.id);
    setupTouchDrag(handle, row, task.id);
    setupSwipeActions(row, wrapper, task.id);

    // 📂 折りたたみ・展開トグルボタン (▼ / ▶)
    const toggleBtn = document.createElement("button");
    toggleBtn.className = `w-4 h-4 flex items-center justify-center rounded text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition shrink-0 select-none ${hasChildren ? '' : 'opacity-0 pointer-events-none'}`;
    toggleBtn.title = isCollapsed ? "子タスクを展開" : "子タスクを折りたたむ";
    toggleBtn.innerHTML = isCollapsed 
        ? '<i class="fa-solid fa-caret-right text-[11px] text-indigo-500"></i>' 
        : '<i class="fa-solid fa-caret-down text-[11px]"></i>';
    
    toggleBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        task.collapsed = !task.collapsed;
        renderTree();
        saveFileData(false, false);
    });

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = !!task.completed;
    checkbox.className = "rounded border-slate-300 text-indigo-600 focus:ring-0 focus:ring-offset-0 cursor-pointer h-3.5 w-3.5 select-none";
    checkbox.addEventListener("change", () => {
        pushHistory();
        task.completed = checkbox.checked;
        if (task.completed) triggerConfetti();
        renderTree();
        saveFileData();
        renderActiveMindmap(task.id);
    });

    const input = document.createElement("input");
    input.type = "text";
    input.value = task.text || "";
    input.dataset.id = task.id;
    input.placeholder = "タスクを入力...";
    updateTaskInputStyles(input, task);
    input.addEventListener("paste", (e) => handleSmartPaste(e, task.id));
    setupInputEvents(input, task, parent, index);

    // 👆 500ms 長押しでクイックメニュー表示
    let lpTimer = null;
    row.addEventListener("touchstart", (e) => {
        if (e.target.closest(".drag-handle")) return;
        lpTimer = setTimeout(() => {
            openLongPressMenu(task);
        }, 550);
    }, { passive: true });
    row.addEventListener("touchmove", () => { if (lpTimer) clearTimeout(lpTimer); }, { passive: true });
    row.addEventListener("touchend", () => { if (lpTimer) clearTimeout(lpTimer); }, { passive: true });

    // バッジコンテナ (URLバッジ + 折りたたみ件数バッジ)
    const badgesContainer = document.createElement("div");
    badgesContainer.className = "flex items-center space-x-1 shrink-0 select-none";

    
    if (task.dueDate) {
        const parsed = parseTaskDueDate(`@${task.dueDate}`);
        const dueBadge = document.createElement("span");
        dueBadge.className = `due-badge ${parsed.dueStatus || 'due-future'}`;
        dueBadge.innerHTML = `<i class="fa-regular fa-calendar text-[9px]"></i><span>${task.dueLabel || parsed.dueLabel || task.dueDate}</span>`;
        dueBadge.title = `期日: ${task.dueDate} (クリックでカレンダー登録)`;
        dueBadge.addEventListener("click", (e) => {
            e.stopPropagation();
            addToGoogleCalendar(task.text, task.dueDate);
        });
        badgesContainer.appendChild(dueBadge);
    }

    if (isCollapsed && hasChildren) {
        const countBadge = document.createElement("span");
        countBadge.className = "px-1.5 py-0.2 bg-indigo-50 text-indigo-600 border border-indigo-200 rounded text-[9px] font-bold cursor-pointer hover:bg-indigo-100";
        countBadge.textContent = `+${task.children.length}`;
        countBadge.title = "クリックで展開";
        countBadge.addEventListener("click", (e) => {
            e.stopPropagation();
            task.collapsed = false;
            renderTree();
            saveFileData(false, false);
        });
        badgesContainer.appendChild(countBadge);
    }

    if (task.url) {
        const urlBadge = document.createElement("a");
        urlBadge.href = task.url;
        urlBadge.target = "_blank";
        urlBadge.className = "flex items-center space-x-1 px-1.5 py-0.5 bg-blue-50 text-blue-600 hover:bg-blue-100 rounded text-[10px] font-medium border border-blue-200/60 max-w-[120px] truncate transition";
        urlBadge.title = task.urlTitle || task.url;
        urlBadge.innerHTML = `<i class="fa-solid fa-arrow-up-right-from-square text-[9px]"></i><span class="truncate">${task.urlTitle || "リンク"}</span>`;
        badgesContainer.appendChild(urlBadge);
    }

    const actionGroup = document.createElement("div");
    actionGroup.className = "action-btn flex items-center space-x-0.5 pl-1 select-none";

    const btnCalendar = document.createElement("button");
    btnCalendar.className = "p-1 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded text-[11px] transition";
    btnCalendar.title = "📅 Googleカレンダーに予定登録";
    btnCalendar.innerHTML = '<i class="fa-regular fa-calendar-plus"></i>';
    btnCalendar.addEventListener("click", (e) => {
        e.stopPropagation();
        addToGoogleCalendar(task.text);
    });

    const btnSnooze = document.createElement("button");
    btnSnooze.className = "p-1 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded text-[11px] transition";
    btnSnooze.title = "⏳ 一時保留（3時間後に自動消滅）";
    btnSnooze.innerHTML = '<i class="fa-solid fa-hourglass-half"></i>';
    btnSnooze.addEventListener("click", (e) => {
        e.stopPropagation();
        snoozeTask(task.id);
    });

    const btnAi = document.createElement("button");
    btnAi.className = "p-1 text-slate-400 hover:text-purple-600 hover:bg-purple-50 rounded text-[11px] transition";
    btnAi.title = "🤖 AIでサブタスクに自動分解";
    btnAi.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i>';
    btnAi.addEventListener("click", (e) => {
        e.stopPropagation();
        decomposeTaskWithAi(task);
    });

    const btnDel = document.createElement("button");
    btnDel.className = "p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded text-[11px] transition";
    btnDel.title = "削除";
    btnDel.innerHTML = '<i class="fa-solid fa-trash-can"></i>';
    btnDel.addEventListener("click", (e) => {
        e.stopPropagation();
        pushHistory();
        deleteTask(task.id);
        renderActiveMindmap();
    });

    actionGroup.appendChild(btnCalendar);
    actionGroup.appendChild(btnSnooze);
    actionGroup.appendChild(btnAi);
    actionGroup.appendChild(btnDel);

    row.appendChild(handle);
    row.appendChild(toggleBtn);
    row.appendChild(checkbox);
    row.appendChild(input);
    row.appendChild(badgesContainer);
    row.appendChild(actionGroup);
    wrapper.appendChild(row);

    if (task.image) {
        const imgContainer = document.createElement("div");
        imgContainer.className = "ml-8 my-1 relative group inline-block";
        const img = document.createElement("img");
        img.src = task.image;
        img.className = "max-w-xs md:max-w-sm rounded border border-slate-200 shadow-sm cursor-pointer";
        img.addEventListener("click", () => window.open(task.image, '_blank'));
        
        const btnRemoveImg = document.createElement("button");
        btnRemoveImg.className = "absolute top-1 right-1 p-0.5 bg-slate-900/70 hover:bg-slate-900 text-white rounded-full text-[9px] opacity-0 group-hover:opacity-100 transition";
        btnRemoveImg.innerHTML = '<i class="fa-solid fa-xmark"></i>';
        btnRemoveImg.addEventListener("click", (e) => {
            e.stopPropagation();
            task.image = null;
            renderTree();
            saveFileData();
        });
        
        imgContainer.appendChild(img);
        imgContainer.appendChild(btnRemoveImg);
        wrapper.appendChild(imgContainer);
    }

    const childrenContainer = document.createElement("div");
    childrenContainer.className = `children-container ml-6 pl-2 border-l-2 border-slate-100 space-y-0.5 ${isCollapsed && !currentSearchQuery ? 'hidden' : ''}`;
    if (hasChildren) {
        task.children.forEach((child, cIdx) => {
            childrenContainer.appendChild(createTaskElement(child, task, cIdx));
        });
    }
    wrapper.appendChild(childrenContainer);

    return wrapper;
}

// --- 行選択モード ---
function selectRow(taskId, isMulti = false) {
    if (!isMulti) {
        clearRowSelection();
    }
    selectedTaskId = taskId;
    if (selectedTaskIds.has(taskId) && isMulti) {
        selectedTaskIds.delete(taskId);
        const row = document.querySelector(`.task-item[data-id="${taskId}"]`);
        if (row) row.classList.remove("selected-row");
    } else {
        selectedTaskIds.add(taskId);
        const row = document.querySelector(`.task-item[data-id="${taskId}"]`);
        if (row) row.classList.add("selected-row");
    }
}

function clearRowSelection() {
    selectedTaskId = null;
    selectedTaskIds.clear();
    document.querySelectorAll(".task-item.selected-row").forEach(el => {
        el.classList.remove("selected-row");
    });
}

function navigateSelectedRow(direction) {
    const allRows = Array.from(document.querySelectorAll(".task-item"));
    const currentIdx = allRows.findIndex(r => r.dataset.id === selectedTaskId);
    if (currentIdx !== -1) {
        const nextIdx = currentIdx + direction;
        if (nextIdx >= 0 && nextIdx < allRows.length) {
            selectRow(allRows[nextIdx].dataset.id);
        }
    }
}

// --- Googleカレンダー追加 ---
function addToGoogleCalendar(taskText) {
    if (!taskText || !taskText.trim()) {
        showToast("タスク名が空です", "error");
        return;
    }
    const title = encodeURIComponent(taskText.trim());
    const url = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&details=${encodeURIComponent("TaskFlowより登録")}`;
    window.open(url, '_blank');
    showToast("Googleカレンダーの予定作成画面を開きました", "info");
}

// --- 🏷️ スマートタグ ＆ バッジ描画 ---
function renderBadges(container, text, taskObj = null) {
    container.innerHTML = "";
    if (!text && !taskObj) return;

    // 1. #タグ（優先度・分類）
    if (text) {
        const tagMatches = text.match(/#([^\s#@]+)/g);
        if (tagMatches) {
            tagMatches.forEach(tag => {
                const name = tag.substring(1);
                const span = document.createElement("span");
                let badgeClass = "tag-general";
                if (name.includes("緊急") || name.includes("至急") || name.includes("高")) badgeClass = "tag-urgent";
                else if (name.includes("重要") || name.includes("中")) badgeClass = "tag-important";
                else if (name.includes("今日") || name.includes("本日")) badgeClass = "tag-today";

                span.className = `tag-badge ${badgeClass}`;
                span.innerHTML = `#${name}`;
                container.appendChild(span);
            });
        }
    }

    // 2. URLリンクボタン（青色スマートバッジ）
    if (taskObj && taskObj.url) {
        const a = document.createElement("a");
        a.href = taskObj.url;
        a.target = "_blank";
        a.className = "url-tag";
        a.innerHTML = '<i class="fa-solid fa-link text-[9px]"></i><span>リンク</span>';
        a.title = taskObj.url;
        a.addEventListener("mousedown", e => e.stopPropagation());
        a.addEventListener("click", e => e.stopPropagation());
        container.appendChild(a);
    }
}

async function openDriveFileByName(fileName) {
    // サーバーレスモード: Google Drive 検索は将来の Google Drive API 統合で対応
    // 現時点ではブラウザでGoogle Drive Webを開く
    try {
        const driveUrl = `https://drive.google.com/drive/search?q=${encodeURIComponent(fileName)}`;
        window.open(driveUrl, "_blank");
        showToast(`Google Driveで「${fileName}」を検索します`, "info");
    } catch (e) {
        showToast("ファイルを開けませんでした", "error");
    }
}

// --- キーボード＆インライン編集イベント ---
function setupInputEvents(input, badgesContainer, task, parent, index) {
    let compositionJustEnded = false;

    input.addEventListener("compositionstart", () => {
        isComposing = true;
    });

    input.addEventListener("compositionend", () => {
        isComposing = false;
        compositionJustEnded = true;
        setTimeout(() => {
            compositionJustEnded = false;
        }, 80);
    });

    input.addEventListener("focus", () => { lastFocusedTaskId = task.id; });
    input.addEventListener("blur", () => {
        let text = input.value.trim();
        const urlMatch = text.match(/(https?:\/\/[^\s]+)/);
        if (urlMatch) {
            task.url = urlMatch[1];
            text = text.replace(urlMatch[1], "").trim();
            input.value = text;
        }
        task.text = text;
        updateTaskInputStyles(input, task);
        renderBadges(badgesContainer, task.text, task);
        saveFileData();
        renderActiveMindmap();
    });

    input.addEventListener("change", () => {
        const parsed = parseTaskDueDate(input.value);
        if (parsed.dueDate) {
            task.text = parsed.text;
            task.dueDate = parsed.dueDate;
            task.dueLabel = parsed.dueLabel;
            task.dueStatus = parsed.dueStatus;
            renderTree();
            saveFileData();
        }
    });
    input.addEventListener("input", () => {
        task.text = input.value;
        renderBadges(badgesContainer, task.text, task);
        checkMentionTrigger(input);
    });

    input.addEventListener("paste", async (e) => {
        const items = (e.clipboardData || e.originalEvent.clipboardData).items;
        for (let item of items) {
            if (item.type.indexOf("image") !== -1) {
                e.preventDefault();
                const blob = item.getAsFile();
                const reader = new FileReader();
                reader.onload = async (event) => {
                    const base64Data = event.target.result;
                    showToast("画像をアップロード中...", "info");
                    try {
                        const data = await TaskStorage.saveImage(base64Data);
                        if (data.url) {
                            task.image = data.url;
                            renderTree();
                            saveFileData();
                            showToast("画像を保存して貼り付けました！", "success");
                        }
                    } catch (err) {
                        showToast("画像保存に失敗しました", "error");
                    }
                };
                reader.readAsDataURL(blob);
                return;
            }
        }
    });

    input.addEventListener("keydown", (e) => {
        if (isComposing || compositionJustEnded || e.isComposing || e.keyCode === 229) {
            return;
        }

        // Shift+B: 太字トグル
        if (e.shiftKey && e.key.toLowerCase() === "b") {
            e.preventDefault();
            pushHistory();
            task.isBold = !task.isBold;
            updateTaskInputStyles(input, task);
            saveFileData();
            renderActiveMindmap();
            showToast(task.isBold ? "太字を適用しました" : "太字を解除しました", "info");
            return;
        }
        // Shift+U: 下線トグル
        if (e.shiftKey && e.key.toLowerCase() === "u") {
            e.preventDefault();
            pushHistory();
            task.isUnderline = !task.isUnderline;
            updateTaskInputStyles(input, task);
            saveFileData();
            renderActiveMindmap();
            showToast(task.isUnderline ? "下線を適用しました" : "下線を解除しました", "info");
            return;
        }
        // Shift+R: 赤文字トグル
        if (e.shiftKey && e.key.toLowerCase() === "r") {
            e.preventDefault();
            pushHistory();
            task.isRed = !task.isRed;
            updateTaskInputStyles(input, task);
            saveFileData();
            renderActiveMindmap();
            showToast(task.isRed ? "赤文字を適用しました" : "赤文字を解除しました", "info");
            return;
        }

        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            input.blur();
            selectRow(task.id);
            saveFileData();
            return;
        }
        else if (e.key === "Enter" && e.shiftKey) {
            e.preventDefault();
            task.text = input.value.trim();
            if (!task.text) return; // 空文字の場合は連続生成しない
            insertNewTaskAfter(task.id);
        }
        else if (e.key === "Tab" && !e.shiftKey) {
            e.preventDefault();
            indentTask(task.id);
        }
        else if (e.key === "Tab" && e.shiftKey) {
            e.preventDefault();
            outdentTask(task.id);
        }
        else if (e.key === "Backspace" && input.value === "") {
            e.preventDefault();
            deleteTask(task.id);
        }
    });
}

// --- ドラッグ＆ドロップ ---
function setupDragEvents(handle, row, taskId) {
    setupTouchDrag(handle, row, taskId);
    handle.addEventListener("dragstart", (e) => {
        draggedTaskId = taskId;
        row.classList.add("dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", taskId);
    });

    handle.addEventListener("dragend", () => {
        row.classList.remove("dragging");
        clearDragStyles();
        draggedTaskId = null;
    });

    row.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (!draggedTaskId || draggedTaskId === taskId) return;

        const rect = row.getBoundingClientRect();
        const relY = e.clientY - rect.top;
        const relX = e.clientX - rect.left;
        const height = rect.height;

        clearDragStyles();
        
        if (relY < height * 0.30) {
            row.classList.add("drag-over-top");
        } else if (relY > height * 0.70) {
            row.classList.add("drag-over-bottom");
        } else if (relX > 45) {
            row.classList.add("drag-over-child");
        } else if (relX < 15) {
            row.classList.add("drag-over-parent");
        } else {
            row.classList.add("drag-over-bottom");
        }
    });

    row.addEventListener("dragleave", () => {
        clearDragStyles();
    });

    row.addEventListener("drop", (e) => {
        e.preventDefault();
        if (!draggedTaskId || draggedTaskId === taskId) return;

        const rect = row.getBoundingClientRect();
        const relY = e.clientY - rect.top;
        const relX = e.clientX - rect.left;
        const height = rect.height;

        let position = "after";
        if (relY < height * 0.30) {
            position = "before";
        } else if (relY > height * 0.70) {
            position = "after";
        } else if (relX > 45) {
            position = "child";
        } else if (relX < 15) {
            position = "parent";
        } else {
            position = "after";
        }

        moveTask(draggedTaskId, taskId, position);
        clearDragStyles();
    });
}

function clearDragStyles() {
    document.querySelectorAll(".drag-over-top, .drag-over-bottom, .drag-over-child, .drag-over-parent").forEach(el => {
        el.classList.remove("drag-over-top", "drag-over-bottom", "drag-over-child", "drag-over-parent");
    });
}

// --- ⏳ 一時保留ゾーン ---
function setupSnoozeDropZone() {
    const zone = document.getElementById("snoozeContainer");
    if (!zone) return;

    zone.addEventListener("dragover", (e) => {
        e.preventDefault();
        zone.classList.add("snooze-drop-active");
    });

    zone.addEventListener("dragleave", () => {
        zone.classList.remove("snooze-drop-active");
    });

    zone.addEventListener("drop", (e) => {
        e.preventDefault();
        zone.classList.remove("snooze-drop-active");
        if (draggedTaskId) {
            snoozeTask(draggedTaskId);
        }
    });
}

function snoozeTask(taskId) {
    let task = null;
    let originalParentId = null;
    let originalIndex = -1;

    function extract(items, parent = null) {
        for (let i = 0; i < items.length; i++) {
            if (items[i].id === taskId) {
                originalParentId = parent ? parent.id : null;
                originalIndex = i;
                [task] = items.splice(i, 1);
                return true;
            }
            if (items[i].children && extract(items[i].children, items[i])) return true;
        }
        return false;
    }
    extract(taskTree);
    if (!task) return;

    task.snoozed_at = Date.now();
    task.original_pos = {
        parentId: originalParentId,
        index: originalIndex
    };

    snoozedTasks.push(task);

    if (taskTree.length === 0) {
        taskTree = [{ id: generateId(), text: "", completed: false, children: [] }];
    }

    renderTree();
    renderSnoozedTasks();
    renderActiveMindmap();
    saveFileData();
    showToast("タスクを「一時保留」に移動しました（3時間後に自動消滅）", "info");
}

function renderSnoozedTasks() {
    const container = document.getElementById("snoozeContainer");
    if (!container) return;
    container.innerHTML = "";

    if (snoozedTasks.length === 0) {
        container.innerHTML = '<div class="text-center py-1 text-xs text-amber-600/70">現在、保留中のタスクはありません</div>';
        return;
    }

    snoozedTasks.forEach(task => {
        const row = document.createElement("div");
        row.className = "flex items-center justify-between py-1 px-2 bg-white rounded border border-amber-200 text-xs text-slate-700 shadow-sm";
        
        const elapsed = Date.now() - (task.snoozed_at || Date.now());
        const total = 3 * 60 * 60 * 1000;
        const remainingMs = Math.max(0, total - elapsed);
        const remainingHours = Math.floor(remainingMs / (1000 * 60 * 60));
        const remainingMinutes = Math.floor((remainingMs % (1000 * 60 * 60)) / (1000 * 60));

        const leftSide = document.createElement("div");
        leftSide.className = "flex items-center space-x-2 truncate";
        leftSide.innerHTML = `
            <span class="text-amber-500 font-bold"><i class="fa-solid fa-hourglass-half"></i></span>
            <span class="truncate font-medium">${task.text || "（無題タスク）"}</span>
        `;

        const rightSide = document.createElement("div");
        rightSide.className = "flex items-center space-x-2 shrink-0";
        rightSide.innerHTML = `
            <span class="text-[10px] text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded font-medium">消滅まで ${remainingHours}h ${remainingMinutes}m</span>
            <button class="text-slate-400 hover:text-indigo-600 text-xs p-1" title="元の場所に戻す"><i class="fa-solid fa-arrow-rotate-left"></i></button>
            <button class="text-slate-400 hover:text-rose-600 text-xs p-1" title="今すぐ削除"><i class="fa-solid fa-trash-can"></i></button>
        `;

        rightSide.children[1].addEventListener("click", () => {
            unsnoozeTask(task.id);
        });
        rightSide.children[2].addEventListener("click", () => {
            snoozedTasks = snoozedTasks.filter(t => t.id !== task.id);
            renderSnoozedTasks();
            saveFileData();
        });

        row.appendChild(leftSide);
        row.appendChild(rightSide);
        container.appendChild(row);
    });
}

function unsnoozeTask(taskId) {
    const idx = snoozedTasks.findIndex(t => t.id === taskId);
    if (idx === -1) return;

    const [task] = snoozedTasks.splice(idx, 1);
    delete task.snoozed_at;
    const pos = task.original_pos;
    delete task.original_pos;

    let restored = false;

    if (pos) {
        if (pos.parentId) {
            const parent = findTaskById(pos.parentId);
            if (parent) {
                if (!parent.children) parent.children = [];
                const insertIdx = Math.min(pos.index, parent.children.length);
                parent.children.splice(insertIdx, 0, task);
                restored = true;
            }
        } else {
            const insertIdx = Math.min(pos.index, taskTree.length);
            taskTree.splice(insertIdx, 0, task);
            restored = true;
        }
    }

    if (!restored) {
        taskTree.push(task);
    }

    renderTree();
    renderSnoozedTasks();
    renderActiveMindmap();
    saveFileData();
    showToast("タスクを元の場所に戻しました！", "success");
}

function cleanExpiredSnoozedTasks() {
    const total = 3 * 60 * 60 * 1000;
    const now = Date.now();
    const beforeCount = snoozedTasks.length;
    snoozedTasks = snoozedTasks.filter(t => (now - (t.snoozed_at || now)) < total);
    if (snoozedTasks.length < beforeCount) {
        saveFileData();
    }
}

function updateSnoozeTimers() {
    cleanExpiredSnoozedTasks();
    renderSnoozedTasks();
}

// --- ツリー操作関数 ---
function insertNewTaskAfter(targetId) {
    pushHistory();
    const newTask = { id: generateId(), text: "", completed: false, children: [] };
    function insert(items) {
        for (let i = 0; i < items.length; i++) {
            if (items[i].id === targetId) {
                items.splice(i + 1, 0, newTask);
                return true;
            }
            if (items[i].children && insert(items[i].children)) return true;
        }
        return false;
    }
    insert(taskTree);
    renderTree();
    renderActiveMindmap(newTask.id);
    focusTaskInput(newTask.id);
    saveFileData();
}

function indentTask(targetId) {
    pushHistory();
    function findAndIndent(items) {
        for (let i = 0; i < items.length; i++) {
            if (items[i].id === targetId) {
                if (i > 0) {
                    const prevSibling = items[i - 1];
                    const [itemToMove] = items.splice(i, 1);
                    if (!prevSibling.children) prevSibling.children = [];
                    prevSibling.children.push(itemToMove);
                    return true;
                }
                return false;
            }
            if (items[i].children && findAndIndent(items[i].children)) return true;
        }
        return false;
    }
    findAndIndent(taskTree);
    renderTree();
    renderActiveMindmap(targetId);
    if (selectedTaskId) selectRow(targetId);
    else focusTaskInput(targetId);
    saveFileData();
}

function outdentTask(targetId) {
    pushHistory();
    function findAndOutdent(items, parent = null, grandParentItems = taskTree) {
        for (let i = 0; i < items.length; i++) {
            if (items[i].id === targetId) {
                if (parent) {
                    const [itemToMove] = items.splice(i, 1);
                    const pIdx = grandParentItems.findIndex(p => p.id === parent.id);
                    if (pIdx !== -1) {
                        grandParentItems.splice(pIdx + 1, 0, itemToMove);
                    } else {
                        taskTree.push(itemToMove);
                    }
                    return true;
                }
                return false;
            }
            if (items[i].children && findAndOutdent(items[i].children, items[i], items)) return true;
        }
        return false;
    }
    findAndOutdent(taskTree);
    renderTree();
    renderActiveMindmap(targetId);
    if (selectedTaskId) selectRow(targetId);
    else focusTaskInput(targetId);
    saveFileData();
}

function deleteTask(targetId) {
    pushHistory();
    removeTaskById(targetId);
    if (taskTree.length === 0) {
        taskTree = [{ id: generateId(), text: "", completed: false, children: [] }];
    }
    clearRowSelection();
    renderTree();
    renderActiveMindmap();
    saveFileData();
}

function removeTaskById(targetId, items = taskTree) {
    for (let i = 0; i < items.length; i++) {
        if (items[i].id === targetId) {
            return items.splice(i, 1)[0];
        }
        if (items[i].children) {
            const res = removeTaskById(targetId, items[i].children);
            if (res) return res;
        }
    }
    return null;
}

function moveTask(draggedId, targetId, position) {
    if (draggedId === targetId) return;
    pushHistory();
    const itemToMove = removeTaskById(draggedId);
    if (!itemToMove) return;

    function insert(items, parent = null, grandParentItems = taskTree) {
        for (let i = 0; i < items.length; i++) {
            if (items[i].id === targetId) {
                if (position === "before") {
                    items.splice(i, 0, itemToMove);
                } else if (position === "after") {
                    items.splice(i + 1, 0, itemToMove);
                } else if (position === "child") {
                    if (!items[i].children) items[i].children = [];
                    items[i].children.push(itemToMove);
                } else if (position === "parent") {
                    if (parent) {
                        const pIdx = grandParentItems.findIndex(p => p.id === parent.id);
                        if (pIdx !== -1) {
                            grandParentItems.splice(pIdx + 1, 0, itemToMove);
                        } else {
                            taskTree.push(itemToMove);
                        }
                    } else {
                        items.splice(i + 1, 0, itemToMove);
                    }
                }
                return true;
            }
            if (items[i].children && insert(items[i].children, items[i], items)) return true;
        }
        return false;
    }
    insert(taskTree);
    renderTree();
    renderActiveMindmap(draggedId);
    saveFileData();
}

// --- @ メンション検索 ---
function checkMentionTrigger(input) {
    const text = input.value;
    const atIndex = text.lastIndexOf("@");
    if (atIndex !== -1 && (atIndex === text.length - 1 || text.slice(atIndex).indexOf(" ") === -1)) {
        const query = text.slice(atIndex + 1);
        searchDriveFiles(query, input);
    } else {
        hideMentionPopup();
    }
}

async function searchDriveFiles(query, inputEl) {
    // サーバーレスモード: Google Drive 検索は将来対応
    // 現時点ではメンションポップアップに「Google Driveで検索」リンクを表示
    const results = [{
        name: `Google Driveで「${query}」を検索`,
        path: `https://drive.google.com/drive/search?q=${encodeURIComponent(query)}`,
        is_dir: false,
        rel_path: ""
    }];
    showMentionPopup(results, inputEl);
}

function showMentionPopup(results, inputEl) {
    const popup = document.getElementById("mentionPopup");
    const container = document.getElementById("mentionResults");
    if (!popup || !container) return;
    container.innerHTML = "";

    if (!results || results.length === 0) {
        container.innerHTML = '<div class="px-2.5 py-1.5 text-xs text-slate-400">該当するファイルがありません</div>';
    } else {
        results.forEach(item => {
            const row = document.createElement("div");
            row.className = "px-2.5 py-1.5 text-xs hover:bg-indigo-50 cursor-pointer flex items-center justify-between text-slate-700 hover:text-indigo-600 transition";
            row.innerHTML = `
                <div class="flex items-center space-x-1.5 truncate">
                    <i class="fa-solid ${item.is_dir ? 'fa-folder text-amber-500' : 'fa-file text-slate-400'} text-[11px]"></i>
                    <span class="font-medium truncate">${item.name}</span>
                </div>
                <span class="text-[9px] text-slate-400 ml-1 shrink-0">${item.is_dir ? 'フォルダ' : 'ファイル'}</span>
            `;
            row.addEventListener("click", () => {
                insertMentionTag(item, inputEl);
                hideMentionPopup();
            });
            container.appendChild(row);
        });
    }

    const rect = inputEl.getBoundingClientRect();
    popup.style.top = `${rect.bottom + window.scrollY + 3}px`;
    popup.style.left = `${rect.left + window.scrollX}px`;
    popup.classList.remove("hidden");
}

function hideMentionPopup() {
    document.getElementById("mentionPopup")?.classList.add("hidden");
}

function insertMentionTag(item, inputEl) {
    const text = inputEl.value;
    const atIndex = text.lastIndexOf("@");
    const beforeAt = text.slice(0, atIndex);
    inputEl.value = `${beforeAt}@${item.name} `;
    inputEl.focus();
    inputEl.dispatchEvent(new Event("input"));
}

// --- 🤖 AI分解・抽出 ---
async function decomposeTaskWithAi(task) {
    showToast("AIがタスクを分解中...", "info");
    try {
        const subtasks = await TaskAI.decompose(task.text);
        if (subtasks && subtasks.length > 0) {
            pushHistory();
            if (!task.children) task.children = [];
            subtasks.forEach(st => {
                task.children.push({ id: generateId(), text: st, completed: false, children: [] });
            });
            renderTree();
            renderActiveMindmap();
            saveFileData();
            showToast("サブタスクを自動生成しました！", "success");
        }
    } catch (e) {
        showToast("AI分解に失敗しました", "error");
    }
}

async function runAiExtract() {
    const text = document.getElementById("aiInputText")?.value;
    if (!text || !text.trim()) return;

    showToast("AIが文章からタスクを抽出中...", "info");
    try {
        const tasks = await TaskAI.extract(text);
        if (tasks && tasks.length > 0) {
            pushHistory();
            tasks.forEach(t => {
                taskTree.push({ id: generateId(), text: t, completed: false, children: [] });
            });
            renderTree();
            renderActiveMindmap();
            saveFileData();
            document.getElementById("aiModal")?.classList.add("hidden");
            const inputEl = document.getElementById("aiInputText");
            if (inputEl) inputEl.value = "";
            showToast(`${tasks.length}件のタスクを抽出しました！`, "success");
        }
    } catch (e) {
        showToast("タスク抽出に失敗しました", "error");
    }
}

// --- カスタムモーダル ---
function showCustomPrompt(title, desc) {
    return new Promise((resolve) => {
        const modal = document.getElementById("customPromptModal");
        const titleEl = document.getElementById("customPromptTitle");
        const descEl = document.getElementById("customPromptDesc");
        const inputEl = document.getElementById("customPromptInput");
        const btnOk = document.getElementById("btnCustomPromptOk");
        const btnCancel = document.getElementById("btnCustomPromptCancel");

        if (titleEl) titleEl.textContent = title;
        if (descEl) descEl.textContent = desc;
        if (inputEl) inputEl.value = "";
        modal?.classList.remove("hidden");
        inputEl?.focus();

        function cleanup() {
            modal?.classList.add("hidden");
            btnOk?.removeEventListener("click", onOk);
            btnCancel?.removeEventListener("click", onCancel);
            inputEl?.removeEventListener("keydown", onKey);
        }

        function onOk() {
            const val = inputEl ? inputEl.value.trim() : "";
            cleanup();
            resolve(val);
        }

        function onCancel() {
            cleanup();
            resolve(null);
        }

        function onKey(e) {
            if (e.key === "Enter") onOk();
            else if (e.key === "Escape") onCancel();
        }

        btnOk?.addEventListener("click", onOk);
        btnCancel?.addEventListener("click", onCancel);
        inputEl?.addEventListener("keydown", onKey);
    });
}

function showCustomConfirm(title, message) {
    return new Promise((resolve) => {
        const modal = document.getElementById("customConfirmModal");
        const titleEl = document.getElementById("customConfirmTitle");
        const msgEl = document.getElementById("customConfirmMessage");
        const btnOk = document.getElementById("btnCustomConfirmOk");
        const btnCancel = document.getElementById("btnCustomConfirmCancel");

        if (titleEl) titleEl.textContent = title;
        if (msgEl) msgEl.textContent = message;
        modal?.classList.remove("hidden");

        function cleanup() {
            modal?.classList.add("hidden");
            btnOk?.removeEventListener("click", onOk);
            btnCancel?.removeEventListener("click", onCancel);
        }

        function onOk() {
            cleanup();
            resolve(true);
        }

        function onCancel() {
            cleanup();
            resolve(false);
        }

        btnOk?.addEventListener("click", onOk);
        btnCancel?.addEventListener("click", onCancel);
    });
}

// --- 紙吹雪エフェクト ---
function triggerConfetti() {
    if (typeof confetti === "function") {
        confetti({
            particleCount: 40,
            spread: 50,
            origin: { y: 0.8 },
            colors: ['#6366f1', '#a855f7', '#ec4899', '#10b981']
        });
    }
    const cheers = ["🎉 ナイス完了！", "✨ さすが！", "⚡ タイパ最高！", "💪 順調です！"];
    const randomCheer = cheers[Math.floor(Math.random() * cheers.length)];
    showToast(randomCheer, "success");
}

function generateId() {
    return Math.random().toString(36).substr(2, 9);
}

function focusTaskInput(taskId) {
    setTimeout(() => {
        const wrapper = document.querySelector(`[data-id="${taskId}"]`);
        if (wrapper) {
            const input = wrapper.querySelector(".task-input");
            if (input) {
                input.focus();
                const val = input.value;
                input.value = '';
                input.value = val;
            }
        }
    }, 30);
}

function collectTreeData() {
    document.querySelectorAll("#treeContainer > div").forEach(wrapper => {
        syncDomToTask(wrapper);
    });
}

function syncDomToTask(wrapper) {
    const id = wrapper.dataset.id;
    if (!id) return;
    const task = findTaskById(id);
    if (!task) return;
    
    const input = wrapper.querySelector(".task-input");
    if (input) task.text = input.value;
    
    const checkbox = wrapper.querySelector("input[type='checkbox']");
    if (checkbox) task.completed = checkbox.checked;
    
    const childrenContainer = wrapper.querySelector(".children-container");
    if (childrenContainer) {
        childrenContainer.childNodes.forEach(childWrapper => {
            if (childWrapper.dataset && childWrapper.dataset.id) {
                syncDomToTask(childWrapper);
            }
        });
    }
}

function findTaskById(id, items = taskTree) {
    for (let item of items) {
        if (item.id === id) return item;
        if (item.children) {
            const found = findTaskById(id, item.children);
            if (found) return found;
        }
    }
    return null;
}

function showToast(msg, type = "info") {
    const toast = document.getElementById("toast");
    const toastMsg = document.getElementById("toastMsg");
    const toastIcon = document.getElementById("toastIcon");

    if (!toast || !toastMsg) return;
    toastMsg.textContent = msg;
    if (type === "success") {
        if (toastIcon) toastIcon.className = "fa-solid fa-circle-check text-emerald-400";
    } else if (type === "error") {
        if (toastIcon) toastIcon.className = "fa-solid fa-circle-exclamation text-rose-400";
    } else {
        if (toastIcon) toastIcon.className = "fa-solid fa-circle-info text-indigo-400";
    }

    toast.classList.remove("translate-y-12", "opacity-0");
    setTimeout(() => {
        toast.classList.add("translate-y-12", "opacity-0");
    }, 2500);
}

// --- 矩形選択（ドラッグでの範囲選択） ---
let selectionBoxEl = null;
let selStartX = 0, selStartY = 0;
let isBoxSelecting = false;

function setupBoxSelection() {
    document.addEventListener("mousedown", (e) => {
        const workspace = document.getElementById("workspacePane");
        if (!workspace) return;
        
        // 空白エリアをクリックした場合のみ矩形選択を開始
        if (e.target !== workspace && e.target.id !== "treeContainer" && !e.target.classList.contains("children-container")) return;
        
        isBoxSelecting = true;
        selStartX = e.pageX;
        selStartY = e.pageY;
        
        if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
            clearRowSelection();
        }
        
        selectionBoxEl = document.createElement("div");
        selectionBoxEl.style.position = "absolute";
        selectionBoxEl.style.border = "1px solid rgba(79, 70, 229, 0.6)";
        selectionBoxEl.style.backgroundColor = "rgba(99, 102, 241, 0.15)";
        selectionBoxEl.style.zIndex = "9999";
        selectionBoxEl.style.left = selStartX + "px";
        selectionBoxEl.style.top = selStartY + "px";
        selectionBoxEl.style.width = "0px";
        selectionBoxEl.style.height = "0px";
        selectionBoxEl.style.pointerEvents = "none";
        document.body.appendChild(selectionBoxEl);
    });

    document.addEventListener("mousemove", (e) => {
        if (!isBoxSelecting || !selectionBoxEl) return;
        
        const curX = e.pageX;
        const curY = e.pageY;
        
        const left = Math.min(selStartX, curX);
        const top = Math.min(selStartY, curY);
        const width = Math.abs(curX - selStartX);
        const height = Math.abs(curY - selStartY);
        
        selectionBoxEl.style.left = left + "px";
        selectionBoxEl.style.top = top + "px";
        selectionBoxEl.style.width = width + "px";
        selectionBoxEl.style.height = height + "px";
        
        const boxRect = selectionBoxEl.getBoundingClientRect();
        const rows = document.querySelectorAll(".task-item");
        rows.forEach(row => {
            const rowRect = row.getBoundingClientRect();
            const overlap = !(
                boxRect.right < rowRect.left || 
                boxRect.left > rowRect.right || 
                boxRect.bottom < rowRect.top || 
                boxRect.top > rowRect.bottom
            );
            const taskId = row.dataset.id;
            if (overlap) {
                selectedTaskIds.add(taskId);
                row.classList.add("selected-row");
                selectedTaskId = taskId;
            }
        });
    });

    document.addEventListener("mouseup", () => {
        if (isBoxSelecting) {
            isBoxSelecting = false;
            if (selectionBoxEl) {
                selectionBoxEl.remove();
                selectionBoxEl = null;
            }
        }
    });
}


// --- 📱 モバイル＆フォーカス補助 ---
let lastFocusedTaskId = null;

function getActiveOrSelectedTaskId() {
    if (selectedTaskId) return selectedTaskId;
    if (document.activeElement && document.activeElement.classList.contains("task-input")) {
        const item = document.activeElement.closest(".task-item");
        if (item) return item.dataset.id;
    }
    if (lastFocusedTaskId && findTaskById(lastFocusedTaskId)) return lastFocusedTaskId;
    return taskTree.length > 0 ? taskTree[0].id : null;
}

function toggleTaskFormat(taskId, propertyName) {
    const task = findTaskById(taskId);
    if (!task) return;
    pushHistory();
    task[propertyName] = !task[propertyName];
    renderTree();
    saveFileData();
    renderActiveMindmap(taskId);
    focusTaskInput(taskId);
    showToast(task[propertyName] ? "書式を適用しました" : "書式を解除しました", "info");
}

// --- 📤 JSON エクスポート & 📥 インポート ---
async function exportJsonFile() {
    collectTreeData();
    try {
        const fileData = await TaskStorage.getFile(currentFileName);
        const jsonStr = JSON.stringify(fileData.data, null, 2);
        const blob = new Blob([jsonStr], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${currentFileName}_backup.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast(`📤 「${currentFileName}」をJSONダウンロードしました！`, "success");
    } catch (e) {
        showToast("エクスポートに失敗しました", "error");
    }
}

async function handleJsonImport(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        let importedTasks = [];
        let importedSnoozed = [];

        if (Array.isArray(parsed)) {
            importedTasks = parsed;
        } else if (parsed && typeof parsed === "object") {
            importedTasks = parsed.tasks || [];
            importedSnoozed = parsed.snoozed || [];
        }

        if (importedTasks.length === 0) {
            showToast("有効なタスクデータが見つかりませんでした", "error");
            return;
        }

        const baseName = file.name.replace(/\.json$/i, "").replace(/_backup$/i, "");
        const newName = await showCustomPrompt("インポートするリスト名", "新しいリスト名を入力してください", baseName);
        if (!newName || !newName.trim()) return;

        await TaskStorage.createFile(newName.trim());
        await TaskStorage.saveFile(newName.trim(), { tasks: importedTasks, snoozed: importedSnoozed });
        await loadFilesList();
        const selector = document.getElementById("fileSelector");
        if (selector) selector.value = newName.trim();
        loadFileData(newName.trim());

        showToast(`📥 「${newName.trim()}」として復元しました！`, "success");
        triggerConfetti();
    } catch (err) {
        showToast("JSONファイルの読み込みに失敗しました", "error");
    } finally {
        event.target.value = "";
    }
}

// --- 👆 スマホ タッチ操作によるドラッグ＆ドロップ ---
let touchDragElement = null;
let touchDragTaskId = null;

function setupTouchDrag(handle, row, taskId) {
    let autoScrollInterval = null;

    handle.addEventListener("touchstart", (e) => {
        if (e.touches.length !== 1) return;
        e.preventDefault(); // 画面スクロールを完全に防止
        touchDragTaskId = taskId;
        touchDragElement = row;
        row.classList.add("touch-dragging");
        try { navigator.vibrate?.(15); } catch(err) {}
    }, { passive: false });

    handle.addEventListener("touchmove", (e) => {
        if (!touchDragTaskId) return;
        e.preventDefault(); // 画面スクロールを100%遮断
        
        const touch = e.touches[0];
        const clientY = touch.clientY;
        const windowHeight = window.innerHeight;

        // 自動エッジスクロール (画面上端/下端に近づいたら自動スクロール)
        if (clientY < 80) {
            window.scrollBy({ top: -10, behavior: 'auto' });
        } else if (clientY > windowHeight - 80) {
            window.scrollBy({ top: 10, behavior: 'auto' });
        }

        const targetEl = document.elementFromPoint(touch.clientX, touch.clientY);
        const targetRow = targetEl?.closest(".task-item");
        
        document.querySelectorAll(".task-item").forEach(r => r.classList.remove("drag-over-top", "drag-over-bottom", "drag-over-child"));

        if (targetRow && targetRow.dataset.id !== touchDragTaskId) {
            const rect = targetRow.getBoundingClientRect();
            const relY = (touch.clientY - rect.top) / rect.height;
            if (relY < 0.25) {
                targetRow.classList.add("drag-over-top");
            } else if (relY > 0.75) {
                targetRow.classList.add("drag-over-bottom");
            } else {
                targetRow.classList.add("drag-over-child");
            }
        }
    }, { passive: false });

    handle.addEventListener("touchend", (e) => {
        if (!touchDragTaskId) return;
        const touch = e.changedTouches[0];
        const targetEl = document.elementFromPoint(touch.clientX, touch.clientY);
        const targetRow = targetEl?.closest(".task-item");

        if (targetRow && targetRow.dataset.id !== touchDragTaskId) {
            const targetId = targetRow.dataset.id;
            const rect = targetRow.getBoundingClientRect();
            const relY = (touch.clientY - rect.top) / rect.height;
            const dropPosition = relY < 0.25 ? "above" : relY > 0.75 ? "below" : "child";

            pushHistory();
            const movedTask = removeTaskById(touchDragTaskId);
            if (movedTask) {
                if (dropPosition === "child") {
                    const targetTask = findTaskById(targetId);
                    if (targetTask) {
                        if (!targetTask.children) targetTask.children = [];
                        targetTask.children.push(movedTask);
                    }
                } else if (dropPosition === "above") {
                    insertTaskRelative(movedTask, targetId, "above");
                } else {
                    insertTaskRelative(movedTask, targetId, "below");
                }
                renderTree();
                saveFileData();
                try { navigator.vibrate?.(25); } catch(err) {}
                showToast("タスクを並べ替えました", "info");
            }
        }

        document.querySelectorAll(".task-item").forEach(r => r.classList.remove("drag-over-top", "drag-over-bottom", "drag-over-child", "touch-dragging"));
        touchDragTaskId = null;
        touchDragElement = null;
    });
}


// --- ❓ 操作ヘルプモーダル ---
function openHelpModal() {
    document.getElementById("helpModal")?.classList.remove("hidden");
}

function closeHelpModal() {
    document.getElementById("helpModal")?.classList.add("hidden");
}


// --- 📅 自然言語 期日パーサー (NLP Due Date Parser) ---
function parseTaskDueDate(text) {
    if (!text) return { text: "", dueDate: null, dueLabel: null, dueStatus: null };
    
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;

    let parsedDate = null;
    let label = null;
    let cleanText = text;

    // @今日
    if (/@今日\b|@today\b/i.test(text)) {
        parsedDate = todayStr;
        label = "今日";
        cleanText = text.replace(/@今日|@today/gi, "").trim();
    }
    // @明日
    else if (/@明日\b|@tomorrow\b/i.test(text)) {
        parsedDate = tomorrowStr;
        label = "明日";
        cleanText = text.replace(/@明日|@tomorrow/gi, "").trim();
    }
    // @YYYY-MM-DD
    else {
        const fullDateMatch = text.match(/@(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
        if (fullDateMatch) {
            const y = fullDateMatch[1];
            const m = String(fullDateMatch[2]).padStart(2, '0');
            const d = String(fullDateMatch[3]).padStart(2, '0');
            parsedDate = `${y}-${m}-${d}`;
            label = `${parseInt(m)}/${parseInt(d)}`;
            cleanText = text.replace(fullDateMatch[0], "").trim();
        } else {
            // @M/D または @M月D日
            const shortDateMatch = text.match(/@(\d{1,2})[-/月](\d{1,2})日?/);
            if (shortDateMatch) {
                const y = now.getFullYear();
                const m = String(shortDateMatch[1]).padStart(2, '0');
                const d = String(shortDateMatch[2]).padStart(2, '0');
                parsedDate = `${y}-${m}-${d}`;
                label = `${parseInt(m)}/${parseInt(d)}`;
                cleanText = text.replace(shortDateMatch[0], "").trim();
            }
        }
    }

    let status = "due-future";
    if (parsedDate) {
        if (parsedDate < todayStr) {
            status = "due-overdue";
            label = `超過 (${label || parsedDate})`;
        } else if (parsedDate === todayStr) {
            status = "due-today";
            label = "今日";
        } else if (parsedDate === tomorrowStr) {
            status = "due-tomorrow";
            label = "明日";
        }
    }

    return { text: cleanText, dueDate: parsedDate, dueLabel: label, dueStatus: status };
}

// --- ⌨️ Cmd+K / Ctrl+K 統合コマンドパレット ---
let selectedCmdIndex = 0;
let filteredCommands = [];

const DEFAULT_COMMANDS = [
    { id: "ai_decompose", title: "🤖 AIでサブタスクに分解", icon: "fa-wand-magic-sparkles", cat: "AI", action: () => { const id = getActiveOrSelectedTaskId(); if (id) decomposeTaskWithAi(findTaskById(id)); } },
    { id: "ai_report", title: "📝 今日の業務日報を生成", icon: "fa-file-lines", cat: "AI", action: () => generateDailyReport() },
    { id: "ai_priority", title: "⚡ 優先度マトリクスで自動ソート", icon: "fa-arrow-down-wide-short", cat: "AI", action: () => sortTasksByPriority() },
    { id: "ai_brainstorm", title: "💡 アイデアをブレスト（4つの視点）", icon: "fa-lightbulb", cat: "AI", action: () => { const id = getActiveOrSelectedTaskId(); if (id) brainstormIdeas(findTaskById(id)); } },
    { id: "collapse_all", title: "📂 すべてのタスクを折りたたむ", icon: "fa-folder-closed", cat: "表示", action: () => { setAllTasksCollapsed(true); } },
    { id: "expand_all", title: "📖 すべてのタスクを展開する", icon: "fa-folder-open", cat: "表示", action: () => { setAllTasksCollapsed(false); } },
    { id: "export_json", title: "📤 JSONバックアップをダウンロード", icon: "fa-download", cat: "データ", action: () => exportJsonFile() },
    { id: "import_json", title: "📥 JSONバックアップを復元", icon: "fa-upload", cat: "データ", action: () => document.getElementById("jsonFileInput")?.click() },
    { id: "export_opml", title: "📤 OPMLエクスポート (XMind/Workflowy互換)", icon: "fa-file-code", cat: "データ", action: () => exportOpmlFile() },
    { id: "import_opml", title: "📥 OPMLインポート", icon: "fa-file-import", cat: "データ", action: () => document.getElementById("opmlFileInput")?.click() },
    { id: "delete_completed", title: "🧹 完了済みタスクを一括削除", icon: "fa-trash-can", cat: "タスク", action: () => deleteCompletedTasks() },
    { id: "help_shortcuts", title: "⌨️ キーボードショートカット一覧", icon: "fa-keyboard", cat: "ヘルプ", action: () => openHelpModal() },
    { id: "open_settings", title: "⚙️ 設定を開く (APIキー・Google認証)", icon: "fa-gear", cat: "設定", action: () => openSettingsModal() }
];

function openCommandPalette() {
    const modal = document.getElementById("commandPaletteModal");
    const input = document.getElementById("cmdInput");
    if (!modal || !input) return;
    modal.classList.remove("hidden");
    input.value = "";
    selectedCmdIndex = 0;
    renderCommandList("");
    input.focus();
}

function closeCommandPalette() {
    document.getElementById("commandPaletteModal")?.classList.add("hidden");
}

function setAllTasksCollapsed(isCollapsed) {
    function recurse(tasks) {
        tasks.forEach(t => {
            if (t.children && t.children.length > 0) {
                t.collapsed = isCollapsed;
                recurse(t.children);
            }
        });
    }
    pushHistory();
    recurse(taskTree);
    renderTree();
    saveFileData(false, false);
    showToast(isCollapsed ? "全タスクを折りたたみ" : "全タスクを展開しました", "info");
}

function renderCommandList(query) {
    const listEl = document.getElementById("cmdList");
    if (!listEl) return;
    listEl.innerHTML = "";
    
    const q = query.trim().toLowerCase();
    filteredCommands = DEFAULT_COMMANDS.filter(cmd => cmd.title.toLowerCase().includes(q) || cmd.cat.toLowerCase().includes(q));

    // タスクへのジャンプ候補も追加
    if (q) {
        function searchTasks(tasks) {
            tasks.forEach(t => {
                if ((t.text || "").toLowerCase().includes(q)) {
                    filteredCommands.push({
                        id: "jump_" + t.id,
                        title: `タスクへジャンプ: 「${t.text}」`,
                        icon: "fa-arrow-right",
                        cat: "タスク",
                        action: () => {
                            focusTaskInput(t.id);
                        }
                    });
                }
                if (t.children) searchTasks(t.children);
            });
        }
        searchTasks(taskTree);
    }

    if (filteredCommands.length === 0) {
        listEl.innerHTML = '<div class="p-4 text-center text-slate-400 text-xs">一致するコマンドが見つかりません</div>';
        return;
    }

    if (selectedCmdIndex >= filteredCommands.length) selectedCmdIndex = 0;

    filteredCommands.forEach((cmd, idx) => {
        const item = document.createElement("div");
        item.className = `cmd-item flex items-center justify-between p-2 rounded-xl cursor-pointer transition ${idx === selectedCmdIndex ? 'active bg-indigo-50 text-indigo-700 font-semibold' : 'text-slate-700 hover:bg-slate-50'}`;
        item.innerHTML = `
            <div class="flex items-center space-x-2.5">
                <i class="fa-solid ${cmd.icon} text-slate-400 text-xs w-4 text-center"></i>
                <span class="text-xs">${cmd.title}</span>
            </div>
            <span class="text-[10px] text-slate-400 px-1.5 py-0.5 bg-white border border-slate-200 rounded font-mono">${cmd.cat}</span>
        `;
        item.addEventListener("click", () => {
            closeCommandPalette();
            cmd.action();
        });
        listEl.appendChild(item);
    });
}

// --- 📂 OPML エクスポート & インポート ---
async function exportOpmlFile() {
    collectTreeData();
    try {
        const xmlStr = await TaskStorage.exportAsOpml(currentFileName);
        const blob = new Blob([xmlStr], { type: "text/xml;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${currentFileName}.opml`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast(`📤 「${currentFileName}.opml」をエクスポートしました！`, "success");
    } catch (e) {
        showToast("OPMLエクスポートに失敗しました", "error");
    }
}

async function handleOpmlImport(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
        const text = await file.text();
        const res = await TaskStorage.importFromOpml(text);
        if (!res.tasks || res.tasks.length === 0) {
            showToast("有効なタスクデータが見つかりませんでした", "error");
            return;
        }

        const baseName = res.name || file.name.replace(/\.opml$/i, "").replace(/\.xml$/i, "");
        const newName = await showCustomPrompt("OPMLリスト名", "新しいリスト名を入力してください", baseName);
        if (!newName || !newName.trim()) return;

        await TaskStorage.createFile(newName.trim());
        await TaskStorage.saveFile(newName.trim(), { tasks: res.tasks, snoozed: [] });
        await loadFilesList();
        const selector = document.getElementById("fileSelector");
        if (selector) selector.value = newName.trim();
        loadFileData(newName.trim());

        showToast(`📥 OPML「${newName.trim()}」をインポートしました！`, "success");
        triggerConfetti();
    } catch (err) {
        showToast("OPMLファイルの読み込みに失敗しました", "error");
    } finally {
        event.target.value = "";
    }
}


// --- 📋 スマートペースト（複数行・インデント自動解析） ---
function parseIndentedTextToTree(text) {
    const lines = text.split(/\r?\n/).filter(line => line.trim().length > 0);
    if (lines.length === 0) return [];

    const rootNodes = [];
    const stack = []; // [{ level, node }]

    lines.forEach(line => {
        // Calculate indent level (tabs = 2 spaces, 2 spaces = 1 level)
        const match = line.match(/^([ \t]*)/);
        const indentStr = match ? match[1] : "";
        const indentLevel = indentStr.replace(/\t/g, "  ").length / 2;

        let cleanText = line.trim()
            .replace(/^[-*+]\s+(\[[ xX]\]\s*)?/, "") // remove Markdown list & checkbox
            .replace(/^\d+[.)]\s+/, ""); // remove numbered list

        const isCompleted = /^[-*+]\s+\[[xX]\]/.test(line.trim());
        const dueDateInfo = parseTaskDueDate(cleanText);

        const node = {
            id: generateId(),
            text: dueDateInfo.text || cleanText,
            completed: isCompleted,
            dueDate: dueDateInfo.dueDate,
            dueLabel: dueDateInfo.dueLabel,
            dueStatus: dueDateInfo.dueStatus,
            children: []
        };

        while (stack.length > 0 && stack[stack.length - 1].level >= indentLevel) {
            stack.pop();
        }

        if (stack.length === 0) {
            rootNodes.push(node);
        } else {
            stack[stack.length - 1].node.children.push(node);
        }

        stack.push({ level: indentLevel, node: node });
    });

    return rootNodes;
}

function handleSmartPaste(e, targetTaskId) {
    const text = e.clipboardData?.getData("text/plain");
    if (!text || !text.includes("\n")) return; // Single line pastes normally

    e.preventDefault();
    const newNodes = parseIndentedTextToTree(text);
    if (newNodes.length === 0) return;

    pushHistory();
    if (targetTaskId) {
        const target = findTaskById(targetTaskId);
        if (target) {
            if (!target.children) target.children = [];
            target.children.push(...newNodes);
        } else {
            taskTree.push(...newNodes);
        }
    } else {
        taskTree.push(...newNodes);
    }

    renderTree();
    renderActiveMindmap();
    saveFileData();
    showToast(`📋 スマートペーストで ${newNodes.length} 件のタスクツリーを展開しました！`, "success");
    triggerConfetti();
}

// --- 📝 全文Markdown一括編集モーダル ---
function openMarkdownEditorModal() {
    const modal = document.getElementById("markdownModal");
    const textarea = document.getElementById("markdownEditTextarea");
    if (!modal || !textarea) return;

    function treeToMarkdown(tasks, indent = 0) {
        let md = "";
        const sp = "  ".repeat(indent);
        tasks.forEach(t => {
            const chk = t.completed ? "[x]" : "[ ]";
            const due = t.dueDate ? ` @${t.dueDate}` : "";
            md += `${sp}- ${chk} ${t.text || ""}${due}\n`;
            if (t.children && t.children.length > 0) {
                md += treeToMarkdown(t.children, indent + 1);
            }
        });
        return md;
    }

    textarea.value = treeToMarkdown(taskTree);
    modal.classList.remove("hidden");
    textarea.focus();
}

function closeMarkdownEditorModal() {
    document.getElementById("markdownModal")?.classList.add("hidden");
}

function saveMarkdownFromModal() {
    const textarea = document.getElementById("markdownEditTextarea");
    if (!textarea) return;
    const text = textarea.value;
    const parsed = parseIndentedTextToTree(text);

    pushHistory();
    taskTree = parsed.length > 0 ? parsed : [{ id: generateId(), text: "", completed: false, children: [] }];
    renderTree();
    renderActiveMindmap();
    saveFileData();
    closeMarkdownEditorModal();
    showToast("📝 全文Markdownからツリーを更新しました！", "success");
}

// --- 📁 完了タスク アーカイブ ＆ ログ機能 ---
async function archiveCurrentCompletedTasks() {
    let archivedCount = 0;
    const archivedItems = [];
    const nowStr = new Date().toLocaleString("ja-JP", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

    function extractCompleted(tasks) {
        for (let i = tasks.length - 1; i >= 0; i--) {
            if (tasks[i].completed) {
                archivedItems.push({
                    id: tasks[i].id,
                    text: tasks[i].text,
                    completedAt: nowStr,
                    fileName: currentFileName
                });
                tasks.splice(i, 1);
                archivedCount++;
            } else if (tasks[i].children && tasks[i].children.length > 0) {
                extractCompleted(tasks[i].children);
            }
        }
    }

    pushHistory();
    extractCompleted(taskTree);
    if (taskTree.length === 0) {
        taskTree = [{ id: generateId(), text: "", completed: false, children: [] }];
    }

    if (archivedCount === 0) {
        showToast("完了済みのタスクはありません", "info");
        return;
    }

    const existingLogs = await TaskStorage.getArchiveLogs();
    const updatedLogs = [...archivedItems, ...existingLogs].slice(0, 200); // Keep max 200
    await TaskStorage.saveArchiveLogs(updatedLogs);

    renderTree();
    renderActiveMindmap();
    saveFileData();
    showToast(`🧹 ${archivedCount} 件の完了タスクをアーカイブログへ退避しました！`, "success");
    renderArchiveLogs();
}

async function renderArchiveLogs() {
    const container = document.getElementById("archiveListContainer");
    if (!container) return;
    container.innerHTML = "";

    const logs = await TaskStorage.getArchiveLogs();
    if (logs.length === 0) {
        container.innerHTML = '<div class="p-6 text-center text-slate-400 text-xs">アーカイブされたタスクはありません</div>';
        return;
    }

    logs.forEach((item, idx) => {
        const row = document.createElement("div");
        row.className = "archive-item flex items-center justify-between p-2 bg-white rounded-lg border border-slate-200/70 text-xs shadow-2xs";
        row.innerHTML = `
            <div class="flex items-center space-x-2 truncate">
                <i class="fa-solid fa-circle-check text-emerald-500 text-[11px]"></i>
                <span class="font-medium text-slate-700 truncate">${encodeXml(item.text)}</span>
            </div>
            <div class="flex items-center space-x-2 shrink-0">
                <span class="text-[10px] text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded font-mono">${item.completedAt}</span>
                <span class="text-[10px] text-indigo-500 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-100">${encodeXml(item.fileName)}</span>
                <button class="text-indigo-600 hover:text-indigo-800 p-1 text-[11px] font-semibold" title="タスク一覧へ復元" data-idx="${idx}">復元</button>
            </div>
        `;
        row.querySelector("button")?.addEventListener("click", () => {
            pushHistory();
            taskTree.push({ id: generateId(), text: item.text, completed: false, children: [] });
            logs.splice(idx, 1);
            TaskStorage.saveArchiveLogs(logs);
            renderArchiveLogs();
            renderTree();
            saveFileData();
            showToast(`「${item.text}」をタスク一覧へ復元しました`, "info");
        });
        container.appendChild(row);
    });
}

function openArchiveModal() {
    document.getElementById("archiveModal")?.classList.remove("hidden");
    renderArchiveLogs();
}

function closeArchiveModal() {
    document.getElementById("archiveModal")?.classList.add("hidden");
}

// --- 📄 自己完結HTMLエクスポート ---
async function exportStandaloneHtmlFile() {
    try {
        const htmlStr = await TaskStorage.exportAsStandaloneHtml(currentFileName);
        const blob = new Blob([htmlStr], { type: "text/html;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${currentFileName}_interactive.html`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast(`📄 「${currentFileName}_interactive.html」を書き出しました！`, "success");
    } catch (e) {
        showToast("HTML書き出しに失敗しました", "error");
    }
}

// --- ⏳ スヌーズタスクの自動復活タイマー ---
function startSnoozeAutoWakeWatcher() {
    setInterval(async () => {
        const now = Date.now();
        let wokenCount = 0;
        for (let i = snoozedTasks.length - 1; i >= 0; i--) {
            const task = snoozedTasks[i];
            const expiresAt = task.expiresAt || (task.snoozedAt + 3 * 60 * 60 * 1000);
            if (now >= expiresAt) {
                snoozedTasks.splice(i, 1);
                taskTree.unshift({
                    id: generateId(),
                    text: `⚡【保留復帰】${task.text}`,
                    completed: false,
                    children: task.children || []
                });
                wokenCount++;
            }
        }
        if (wokenCount > 0) {
            renderTree();
            renderActiveMindmap();
            saveFileData();
            renderSnoozedTasks();
            showToast(`⏰ 保留から ${wokenCount} 件のタスクが復帰しました！`, "info");
        }
    }, 30000); // Check every 30 seconds
}

function switchView(mode) {
    currentViewMode = mode;
    const listBtn = document.getElementById("btnToggleList");
    const mindmapBtn = document.getElementById("btnToggleMindmap");
    const listCont = document.getElementById("listViewContainer");
    const mmCont = document.getElementById("mindmapContainer");

    if (mode === "mindmap") {
        document.body.classList.add("mindmap-fullscreen");
        listCont?.classList.add("hidden");
        mmCont?.classList.remove("hidden");
        listBtn?.classList.remove("bg-white", "text-indigo-600", "shadow-2xs");
        listBtn?.classList.add("text-slate-500");
        mindmapBtn?.classList.add("bg-white", "text-indigo-600", "shadow-2xs");
        mindmapBtn?.classList.remove("text-slate-500");
        renderActiveMindmap();
    } else {
        document.body.classList.remove("mindmap-fullscreen");
        listCont?.classList.remove("hidden");
        mmCont?.classList.add("hidden");
        mindmapBtn?.classList.remove("bg-white", "text-indigo-600", "shadow-2xs");
        mindmapBtn?.classList.add("text-slate-500");
        listBtn?.classList.add("bg-white", "text-indigo-600", "shadow-2xs");
        listBtn?.classList.remove("text-slate-500");
        renderTree();
    }
}

// --- ↩️ リアルタイム Undo (元に戻す) トースト ---
let undoToastTimeout = null;
function showUndoToast(msg) {
    const toast = document.getElementById("undoToast");
    const text = document.getElementById("undoToastText");
    const btn = document.getElementById("btnUndoToastAction");
    if (!toast || !text) return;

    text.textContent = msg;
    toast.classList.add("show");
    
    if (undoToastTimeout) clearTimeout(undoToastTimeout);
    undoToastTimeout = setTimeout(() => {
        toast.classList.remove("show");
    }, 4000);

    btn.onclick = () => {
        undo();
        toast.classList.remove("show");
    };
}

// --- ⬆ ⬇ タスクの1行上下移動 ---
function moveTaskUp(taskId) {
    if (!taskId) return;
    collectTreeData();
    pushHistory();
    function moveInArray(arr) {
        for (let i = 0; i < arr.length; i++) {
            if (arr[i].id === taskId) {
                if (i > 0) {
                    const temp = arr[i];
                    arr[i] = arr[i - 1];
                    arr[i - 1] = temp;
                    return true;
                }
                return false;
            }
            if (arr[i].children && arr[i].children.length > 0) {
                if (moveInArray(arr[i].children)) return true;
            }
        }
        return false;
    }
    if (moveInArray(taskTree)) {
        renderTree();
        saveFileData();
        const row = document.querySelector(`.task-item[data-id="${taskId}"]`);
        row?.classList.add("selected-row");
        row?.querySelector(".task-input")?.focus();
        try { navigator.vibrate?.(15); } catch(e) {}
    }
}

function moveTaskDown(taskId) {
    if (!taskId) return;
    collectTreeData();
    pushHistory();
    function moveInArray(arr) {
        for (let i = 0; i < arr.length; i++) {
            if (arr[i].id === taskId) {
                if (i < arr.length - 1) {
                    const temp = arr[i];
                    arr[i] = arr[i + 1];
                    arr[i + 1] = temp;
                    return true;
                }
                return false;
            }
            if (arr[i].children && arr[i].children.length > 0) {
                if (moveInArray(arr[i].children)) return true;
            }
        }
        return false;
    }
    if (moveInArray(taskTree)) {
        renderTree();
        saveFileData();
        const row = document.querySelector(`.task-item[data-id="${taskId}"]`);
        row?.classList.add("selected-row");
    }
}


// --- 🧹 ゴーストカードの完全クリーンアップ ---
function cleanupAllGhostCards() {
    document.querySelectorAll(".floating-ghost-card").forEach(el => el.remove());
    floatingGhostCard = null;
    touchDragTaskId = null;
    touchDragElement = null;
    document.querySelectorAll(".task-item").forEach(r => {
        r.classList.remove("drag-over-top", "drag-over-bottom", "drag-over-child", "touch-dragging");
    });
}

// 画面全体のどこで指が離れても・キャンセルされても確実に消去
window.addEventListener("touchend", cleanupAllGhostCards);
window.addEventListener("touchcancel", cleanupAllGhostCards);
window.addEventListener("blur", cleanupAllGhostCards);

function setupTouchDrag(handle, row, taskId) {
    let startX = 0;
    let startY = 0;
    let isDragging = false;

    handle.addEventListener("touchstart", (e) => {
        if (e.touches.length !== 1) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        isDragging = false;
        cleanupAllGhostCards();
        touchDragTaskId = taskId;
        touchDragElement = row;
    }, { passive: true });

    handle.addEventListener("touchmove", (e) => {
        if (!touchDragTaskId) return;
        const touch = e.touches[0];
        const dx = touch.clientX - startX;
        const dy = touch.clientY - startY;
        const dist = Math.hypot(dx, dy);

        // 8px以上動いた時だけドラッグと判定
        if (!isDragging && dist > 8) {
            isDragging = true;
            row.classList.add("touch-dragging");
            
            // ゴーストカード生成
            const task = findTaskById(taskId);
            if (task) {
                cleanupAllGhostCards();
                touchDragTaskId = taskId;
                touchDragElement = row;
                row.classList.add("touch-dragging");

                floatingGhostCard = document.createElement("div");
                floatingGhostCard.className = "floating-ghost-card";
                const childCount = task.children ? task.children.length : 0;
                const badge = childCount > 0 ? `<span class="px-1.5 py-0.5 bg-indigo-100 text-indigo-700 rounded-md text-[10px] font-bold">📁 +${childCount}件</span>` : "";
                floatingGhostCard.innerHTML = `<i class="fa-solid fa-grip-vertical text-indigo-500"></i><span class="truncate max-w-[180px]">${encodeXml(task.text || "タスク")}</span>${badge}`;
                document.body.appendChild(floatingGhostCard);
            }
            try { navigator.vibrate?.(20); } catch(err) {}
        }

        if (isDragging) {
            e.preventDefault();
            const clientY = touch.clientY;
            const windowHeight = window.innerHeight;

            if (floatingGhostCard) {
                floatingGhostCard.style.left = `${touch.clientX}px`;
                floatingGhostCard.style.top = `${touch.clientY - 20}px`;
            }

            if (clientY < 80) {
                window.scrollBy({ top: -12, behavior: 'auto' });
            } else if (clientY > windowHeight - 80) {
                window.scrollBy({ top: 12, behavior: 'auto' });
            }

            const targetEl = document.elementFromPoint(touch.clientX, touch.clientY);
            const targetRow = targetEl?.closest(".task-item");
            
            document.querySelectorAll(".task-item").forEach(r => r.classList.remove("drag-over-top", "drag-over-bottom", "drag-over-child"));

            if (targetRow && targetRow.dataset.id !== touchDragTaskId) {
                const rect = targetRow.getBoundingClientRect();
                const relY = (touch.clientY - rect.top) / rect.height;
                if (relY < 0.25) {
                    targetRow.classList.add("drag-over-top");
                } else if (relY > 0.75) {
                    targetRow.classList.add("drag-over-bottom");
                } else {
                    targetRow.classList.add("drag-over-child");
                }
            }
        }
    }, { passive: false });

    handle.addEventListener("touchend", (e) => {
        if (!isDragging || !touchDragTaskId) {
            cleanupAllGhostCards();
            return;
        }

        const touch = e.changedTouches[0];
        const targetEl = document.elementFromPoint(touch.clientX, touch.clientY);
        const targetRow = targetEl?.closest(".task-item");

        if (targetRow && targetRow.dataset.id !== touchDragTaskId) {
            const targetId = targetRow.dataset.id;
            const rect = targetRow.getBoundingClientRect();
            const relY = (touch.clientY - rect.top) / rect.height;
            const dropPosition = relY < 0.25 ? "above" : relY > 0.75 ? "below" : "child";

            pushHistory();
            const movedTask = removeTaskById(touchDragTaskId);
            if (movedTask) {
                if (dropPosition === "child") {
                    const targetTask = findTaskById(targetId);
                    if (targetTask) {
                        if (!targetTask.children) targetTask.children = [];
                        targetTask.children.push(movedTask);
                    }
                } else if (dropPosition === "above") {
                    insertTaskRelative(movedTask, targetId, "above");
                } else {
                    insertTaskRelative(movedTask, targetId, "below");
                }
                renderTree();
                saveFileData();
                try { navigator.vibrate?.(25); } catch(err) {}
                showUndoToast("タスクを並べ替えました");
            }
        }

        cleanupAllGhostCards();
    });
}

// --- 👈 👉 スワイプアクション (右スワイプで完了 / 左スワイプで削除) ---
function setupSwipeActions(row, wrapper, taskId) {
    let startX = 0;
    let startY = 0;
    let isHorizontalSwipe = false;
    const completeBg = wrapper.querySelector(".swipe-bg-complete");
    const deleteBg = wrapper.querySelector(".swipe-bg-delete");

    row.addEventListener("touchstart", (e) => {
        if (e.target.closest(".drag-handle") || e.target.closest("input") || e.target.closest("button")) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        isHorizontalSwipe = false;
        row.style.transition = "none";
    }, { passive: true });

    row.addEventListener("touchmove", (e) => {
        if (e.target.closest(".drag-handle") || e.target.closest("input") || e.target.closest("button")) return;
        const currentX = e.touches[0].clientX;
        const currentY = e.touches[0].clientY;
        const dx = currentX - startX;
        const dy = currentY - startY;

        if (!isHorizontalSwipe && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
            isHorizontalSwipe = true;
        }

        if (isHorizontalSwipe) {
            e.preventDefault();
            row.style.transform = `translateX(${dx}px)`;
            if (dx > 30) {
                if (completeBg) completeBg.style.opacity = Math.min(1, (dx - 30) / 60);
                if (deleteBg) deleteBg.style.opacity = 0;
            } else if (dx < -30) {
                if (deleteBg) deleteBg.style.opacity = Math.min(1, (-dx - 30) / 60);
                if (completeBg) completeBg.style.opacity = 0;
            } else {
                if (completeBg) completeBg.style.opacity = 0;
                if (deleteBg) deleteBg.style.opacity = 0;
            }
        }
    }, { passive: false });

    row.addEventListener("touchend", (e) => {
        if (!isHorizontalSwipe) return;
        const endX = e.changedTouches[0].clientX;
        const dx = endX - startX;
        row.style.transition = "transform 0.2s cubic-bezier(0.16, 1, 0.3, 1)";

        if (dx > 85) {
            // 右スワイプ: 完了トグル
            row.style.transform = "translateX(100%)";
            setTimeout(() => {
                const task = findTaskById(taskId);
                if (task) {
                    pushHistory();
                    task.completed = !task.completed;
                    renderTree();
                    saveFileData();
                    try { navigator.vibrate?.([15, 40, 15]); } catch(err) {}
                    showUndoToast(task.completed ? "タスクを完了にしました" : "未完了に戻しました");
                }
            }, 180);
        } else if (dx < -85) {
            // 左スワイプ: 削除
            row.style.transform = "translateX(-100%)";
            setTimeout(() => {
                pushHistory();
                removeTaskById(taskId);
                renderTree();
                saveFileData();
                try { navigator.vibrate?.(30); } catch(err) {}
                showUndoToast("タスクを削除しました");
            }, 180);
        } else {
            row.style.transform = "translateX(0)";
            if (completeBg) completeBg.style.opacity = 0;
            if (deleteBg) deleteBg.style.opacity = 0;
        }
        isHorizontalSwipe = false;
    });
}


// --- 📱 Visual Viewport キーボード被り自動スクロール ---
if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => {
        if (document.activeElement && document.activeElement.classList.contains('task-input')) {
            setTimeout(() => {
                document.activeElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 80);
        }
    });
}

// --- 👆 長押し (Long Press) クイックメニュー ---
let currentLongPressTaskId = null;

function openLongPressMenu(task) {
    currentLongPressTaskId = task.id;
    const modal = document.getElementById("longPressMenuModal");
    const preview = document.getElementById("longPressTaskPreview");
    if (!modal || !preview) return;

    preview.textContent = task.text || "（無題タスク）";
    modal.classList.remove("hidden");
    try { navigator.vibrate?.(40); } catch(e) {}
}

function closeLongPressMenu() {
    const modal = document.getElementById("longPressMenuModal");
    modal?.classList.add("hidden");
    currentLongPressTaskId = null;
}

function setupLongPressListeners() {
    document.getElementById("longPressMenuBackdrop")?.addEventListener("click", closeLongPressMenu);

    document.getElementById("lpBtnAi")?.addEventListener("click", () => {
        if (currentLongPressTaskId) {
            const task = findTaskById(currentLongPressTaskId);
            closeLongPressMenu();
            if (task) decomposeTaskWithAi(task);
        }
    });

    document.getElementById("lpBtnBold")?.addEventListener("click", () => {
        if (currentLongPressTaskId) {
            toggleTaskFormat(currentLongPressTaskId, 'isBold');
            closeLongPressMenu();
        }
    });

    document.getElementById("lpBtnRed")?.addEventListener("click", () => {
        if (currentLongPressTaskId) {
            toggleTaskFormat(currentLongPressTaskId, 'isRed');
            closeLongPressMenu();
        }
    });

    document.getElementById("lpBtnDelete")?.addEventListener("click", () => {
        if (currentLongPressTaskId) {
            pushHistory();
            deleteTask(currentLongPressTaskId);
            closeLongPressMenu();
            renderTree();
            renderActiveMindmap();
            saveFileData();
            showUndoToast("タスクを削除しました");
        }
    });
}

// --- 🗺️ マインドマップ直接タッチ編集フローティングツールバー ---
let currentMmTargetTaskId = null;

function setupMindmapDirectTouchToolbar(svg) {
    const toolbar = document.getElementById("mmQuickToolbar");
    if (!toolbar || !svg) return;

    svg.addEventListener("click", (e) => {
        const textEl = e.target.closest("text") || e.target.closest(".mm-node-box");
        if (!textEl) {
            toolbar.classList.add("hidden");
            currentMmTargetTaskId = null;
            return;
        }

        const nodeText = textEl.textContent.trim();
        // Find task by text
        function findByTxt(tasks) {
            for (const t of tasks) {
                if (t.text && nodeText.includes(t.text.trim())) return t;
                if (t.children) {
                    const found = findByTxt(t.children);
                    if (found) return found;
                }
            }
            return null;
        }

        const targetTask = findByTxt(taskTree);
        if (!targetTask) return;

        currentMmTargetTaskId = targetTask.id;
        const rect = textEl.getBoundingClientRect();
        const containerRect = svg.parentElement.getBoundingClientRect();

        toolbar.style.left = `${Math.max(10, rect.left - containerRect.left + rect.width / 2 - 80)}px`;
        toolbar.style.top = `${Math.max(10, rect.top - containerRect.top - 42)}px`;
        toolbar.classList.remove("hidden");
    });
}

function bindMindmapToolbarEvents() {
    const toolbar = document.getElementById("mmQuickToolbar");

    document.getElementById("btnMmEditNode")?.addEventListener("click", () => {
        if (!currentMmTargetTaskId) return;
        const task = findTaskById(currentMmTargetTaskId);
        if (!task) return;
        const newTxt = prompt("タスク名を編集:", task.text);
        if (newTxt !== null && newTxt.trim() !== "") {
            pushHistory();
            task.text = newTxt.trim();
            renderActiveMindmap(task.id);
            saveFileData();
            showToast("タスク名を更新しました", "success");
        }
        toolbar?.classList.add("hidden");
    });

    document.getElementById("btnMmAddChildNode")?.addEventListener("click", () => {
        if (!currentMmTargetTaskId) return;
        const task = findTaskById(currentMmTargetTaskId);
        if (!task) return;
        const childTxt = prompt("追加する子タスク名:");
        if (childTxt && childTxt.trim()) {
            pushHistory();
            if (!task.children) task.children = [];
            const newChild = { id: generateId(), text: childTxt.trim(), completed: false, children: [] };
            task.children.push(newChild);
            renderActiveMindmap(newChild.id);
            saveFileData();
            showToast("子タスクを追加しました", "success");
        }
        toolbar?.classList.add("hidden");
    });

    document.getElementById("btnMmDeleteNode")?.addEventListener("click", () => {
        if (!currentMmTargetTaskId) return;
        pushHistory();
        removeTaskById(currentMmTargetTaskId);
        renderActiveMindmap();
        saveFileData();
        showToast("ノードを削除しました", "info");
        toolbar?.classList.add("hidden");
    });
}
