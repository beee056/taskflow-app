function encodeXml(str) { return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
/**
 * Dexieを使用したタスクデータのローカルストレージモジュール
 */

// APIキーのキャッシュ
let cachedApiKey = "";
// Dexie の DB インスタンス
let db = null;

/**
 * Base64からBlobへの変換ユーティリティ
 * @param {string} base64Data
 * @returns {Blob}
 */
function base64ToBlob(base64Data) {
    const parts = base64Data.split(';base64,');
    const contentType = parts[0].split(':')[1];
    const raw = window.atob(parts[1]);
    const rawLength = raw.length;
    const uInt8Array = new Uint8Array(rawLength);
    for (let i = 0; i < rawLength; ++i) {
        uInt8Array[i] = raw.charCodeAt(i);
    }
    return new Blob([uInt8Array], { type: contentType });
}

window.TaskStorage = {
    /**
     * DBの初期化を行う
     */
    async init() {
        try {
            // グローバル変数 Dexie が読み込まれている前提
            db = new Dexie("TaskFlowDB");
            
            // インデックスの定義（インデックス不要なデータプロパティは指定しなくてよい）
            db.version(1).stores({
                taskFiles: '&name, updatedAt',
                history: '++id, fileName, createdAt',
                images: '&filename, createdAt',
                config: '&key'
            });

            // APIキーのキャッシュ
            const configKey = await db.config.get("gemini_api_key");
            if (configKey && configKey.value) {
                cachedApiKey = configKey.value;
            }
            
            console.log("TaskStorage initialized.");
        } catch (error) {
            console.error("TaskStorage init error:", error);
        }
    },

    /**
     * ファイル一覧を取得する
     * @returns {Promise<{files: string[]}>}
     */
    async listFiles() {
        try {
            const count = await db.taskFiles.count();
            if (count === 0) {
                const defaultName = "タスク一覧";
                const defaultData = { tasks: [], snoozed: [] };
                // 保存して初期データとする
                await this.saveFile(defaultName, defaultData);
                return { files: [defaultName] };
            }
            const allFiles = await db.taskFiles.toArray();
            return { files: allFiles.map(f => f.name) };
        } catch (error) {
            console.error("TaskStorage listFiles error:", error);
            // フォールバック
            return { files: [] };
        }
    },

    /**
     * タスクデータを読み込む
     * @param {string} name ファイル名
     * @returns {Promise<{name: string, data: Object}>}
     */
    async getFile(name) {
        try {
            const file = await db.taskFiles.get(name);
            if (file) {
                return { name: file.name, data: file.data };
            }
            return { name: name, data: { tasks: [], snoozed: [] } };
        } catch (error) {
            console.error("TaskStorage getFile error:", error);
            return { name: name, data: { tasks: [], snoozed: [] } };
        }
    },

    /**
     * タスクデータを保存し、履歴にも保存する
     * @param {string} name ファイル名
     * @param {Object} data タスクデータ
     */
    async saveFile(name, data, syncCloud = true) {
        try {
            const now = Date.now();
            await db.taskFiles.put({ name, data, updatedAt: now });
            
            // 履歴保存
            await db.history.add({ fileName: name, data, createdAt: now });
            
            // 履歴が50件を超えたら古いものを削除
            const historyCount = await db.history.count();
            if (historyCount > 50) {
                const excess = historyCount - 50;
                const oldest = await db.history.orderBy('id').limit(excess).toArray();
                const oldestIds = oldest.map(h => h.id);
                await db.history.bulkDelete(oldestIds);
            }

            // Google Drive クラウド自動同期 (バックグラウンド)
            if (syncCloud && window.TaskGDrive && window.TaskGDrive.isConnected()) {
                window.TaskGDrive.uploadFile(name, data).catch(err => console.warn('Cloud sync error:', err));
            }
        } catch (error) {
            console.error("TaskStorage saveFile error:", error);
        }
    },

    /**
     * 新規ファイル作成
     * @param {string} name ファイル名
     */
    async createFile(name) {
        try {
            const exists = await db.taskFiles.get(name);
            if (!exists) {
                await this.saveFile(name, { tasks: [], snoozed: [] });
            }
        } catch (error) {
            console.error("TaskStorage createFile error:", error);
        }
    },

    /**
     * ファイル削除
     * @param {string} name ファイル名
     */
    async deleteFile(name) {
        try {
            await db.taskFiles.delete(name);
        } catch (error) {
            console.error("TaskStorage deleteFile error:", error);
        }
    },

    /**
     * 画像保存
     * @param {string} imageData Base64文字列
     * @returns {Promise<{url: string, filename: string}>}
     */
    async saveImage(imageData) {
        try {
            const blob = base64ToBlob(imageData);
            // 簡単なファイル名生成
            const filename = "img_" + Date.now() + "_" + Math.floor(Math.random() * 1000) + (blob.type.includes("png") ? ".png" : ".jpg");
            
            await db.images.put({ filename, blob, createdAt: Date.now() });
            
            // Blob URLを作成
            const url = URL.createObjectURL(blob);
            return { url, filename };
        } catch (error) {
            console.error("TaskStorage saveImage error:", error);
            return { url: "", filename: "" };
        }
    },

    /**
     * 設定取得
     * @returns {Promise<{has_key: boolean, masked_key: string}>}
     */
    async getConfig() {
        try {
            const configObj = await db.config.get("gemini_api_key");
            if (configObj && configObj.value) {
                const key = configObj.value;
                const masked = key.length > 10 ? key.substring(0, 6) + "..." + key.substring(key.length - 4) : "****";
                return { has_key: true, masked_key: masked };
            }
            return { has_key: false, masked_key: "" };
        } catch (error) {
            console.error("TaskStorage getConfig error:", error);
            return { has_key: false, masked_key: "" };
        }
    },

    /**
     * 設定保存
     * @param {Object} config 設定オブジェクト
     */
    async saveConfig(config) {
        try {
            if (config.gemini_api_key !== undefined) {
                await db.config.put({ key: "gemini_api_key", value: config.gemini_api_key });
                // キャッシュも更新
                cachedApiKey = config.gemini_api_key;
            }
        } catch (error) {
            console.error("TaskStorage saveConfig error:", error);
        }
    },

    /**
     * キャッシュされたAPIキーを取得（内部用・同期処理）
     * @returns {string}
     */
    getApiKey() {
        return cachedApiKey;
    },

    /**
     * JSONエクスポート (Blob URLを返す)
     * @param {string} name ファイル名
     * @returns {Promise<string>}
     */
    async exportAsJson(name) {
        try {
            const file = await this.getFile(name);
            const jsonStr = JSON.stringify(file.data, null, 2);
            const blob = new Blob([jsonStr], { type: "application/json" });
            return URL.createObjectURL(blob);
        } catch (error) {
            console.error("TaskStorage exportAsJson error:", error);
            return "";
        }
    },

    /**
     * Markdownエクスポート (テキストを返す)
     * @param {string} name ファイル名
     * @returns {Promise<string>}
     */
    async exportAsMarkdown(name) {
        try {
            const file = await this.getFile(name);
            let md = `# ${name}\n\n`;
            
            const renderTasks = (tasks, depth = 0) => {
                let result = "";
                const indent = "  ".repeat(depth);
                for (const task of tasks) {
                    const checked = task.completed ? "[x]" : "[ ]";
                    // テキストプロパティのフォールバック
                    const text = task.text || task.title || task.name || "無名タスク";
                    result += `${indent}- ${checked} ${text}\n`;
                    
                    // サブタスクの探索 (様々な命名パターンに対応)
                    const children = task.subtasks || task.children || task.tasks || [];
                    if (children.length > 0) {
                        result += renderTasks(children, depth + 1);
                    }
                }
                return result;
            };

            if (file.data && file.data.tasks) {
                md += renderTasks(file.data.tasks);
            }
            return md;
        } catch (error) {
            console.error("TaskStorage exportAsMarkdown error:", error);
            return "";
        }
    },

  // --- 📂 OPML エクスポート & インポート ---
  async exportAsOpml(name) {
    const file = await this.getFile(name);
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
    xml += '<opml version="2.0">\n';
    xml += '  <head>\n';
    xml += `    <title>${encodeXml(file.name)}</title>\n`;
    xml += '  </head>\n';
    xml += '  <body>\n';

    function buildNodes(tasks, indent) {
      let res = '';
      const sp = ' '.repeat(indent);
      tasks.forEach(t => {
        const text = encodeXml(t.text || '');
        const completed = t.completed ? ' _status="checked"' : '';
        const dueDate = t.dueDate ? ` _dueDate="${t.dueDate}"` : '';
        if (t.children && t.children.length > 0) {
          res += `${sp}<outline text="${text}"${completed}${dueDate}>\n`;
          res += buildNodes(t.children, indent + 2);
          res += `${sp}</outline>\n`;
        } else {
          res += `${sp}<outline text="${text}"${completed}${dueDate} />\n`;
        }
      });
      return res;
    }

    xml += buildNodes(file.data.tasks || [], 4);
    xml += '  </body>\n';
    xml += '</opml>';
    return xml;
  },

  async importFromOpml(xmlText) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'text/xml');
    const parserError = doc.querySelector('parsererror');
    if (parserError) throw new Error('XMLパースエラー: ' + parserError.textContent);

    const titleEl = doc.querySelector('head > title');
    const title = titleEl ? titleEl.textContent : 'インポートタスク';

    function parseOutline(element) {
      const outlines = Array.from(element.children).filter(el => el.tagName.toLowerCase() === 'outline');
      return outlines.map(el => {
        const text = el.getAttribute('text') || el.getAttribute('title') || '';
        const status = el.getAttribute('_status');
        const dueDate = el.getAttribute('_dueDate');
        const completed = status === 'checked' || status === 'completed';
        const children = parseOutline(el);
        return {
          id: Math.random().toString(36).substring(2, 11),
          text: text,
          completed: completed,
          dueDate: dueDate || null,
          children: children
        };
      });
    }

    const body = doc.querySelector('body');
    const tasks = body ? parseOutline(body) : [];
    return { name: title, tasks: tasks };
  },

  // --- 📁 アーカイブログ ---
  async getArchiveLogs() {
    try {
      if (!db) await this.init();
      const logs = await db.config.get('task_archive_logs');
      return logs ? logs.value : [];
    } catch (e) {
      console.error('getArchiveLogs error:', e);
      return [];
    }
  },

  async saveArchiveLogs(logs) {
    try {
      if (!db) await this.init();
      await db.config.put({ key: 'task_archive_logs', value: logs });
    } catch (e) {
      console.error('saveArchiveLogs error:', e);
    }
  },

  // --- 📄 スタンドアロン自己完結HTML生成 ---
  async exportAsStandaloneHtml(name) {
    const file = await this.getFile(name);
    const md = await this.exportAsMarkdown(name);
    const escapedMd = JSON.stringify(md);
    
    return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${encodeXml(file.name)} - TaskFlow Export</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script src="https://cdn.jsdelivr.net/npm/d3@7"></script>
  <script src="https://cdn.jsdelivr.net/npm/markmap-view@0.17"></script>
  <script src="https://cdn.jsdelivr.net/npm/markmap-lib@0.17"></script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    #mindmapSvg { width: 100%; height: 100%; min-height: 500px; }
  </style>
</head>
<body class="bg-slate-50 text-slate-800 p-4 md:p-8">
  <div class="max-w-5xl mx-auto bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
    <div class="bg-slate-900 text-white p-4 md:p-6 flex items-center justify-between">
      <div class="flex items-center space-x-3">
        <div class="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center text-white font-black text-lg">TF</div>
        <div>
          <h1 class="text-base md:text-lg font-bold">${encodeXml(file.name)}</h1>
          <p class="text-xs text-slate-400">Generated by TaskFlow Interactive Viewer</p>
        </div>
      </div>
      <span class="px-3 py-1 bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 rounded-full text-xs font-semibold">インタラクティブ版</span>
    </div>
    
    <div class="p-4 border-b border-slate-100 bg-slate-50 flex items-center space-x-4 text-xs font-semibold">
      <button id="btnTabMap" class="px-3 py-1.5 bg-indigo-600 text-white rounded-lg shadow-xs"><i class="fa-solid fa-diagram-project mr-1.5"></i>マインドマップ</button>
      <button id="btnTabList" class="px-3 py-1.5 bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 rounded-lg"><i class="fa-solid fa-list-check mr-1.5"></i>Markdownリスト</button>
    </div>

    <div id="mapView" class="p-4 h-[600px] relative">
      <svg id="mindmapSvg"></svg>
    </div>

    <div id="listView" class="hidden p-6">
      <pre class="bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs font-mono text-slate-700 leading-relaxed overflow-x-auto whitespace-pre-wrap">${encodeXml(md)}</pre>
    </div>
  </div>

  <script>
    const mdContent = ${escapedMd};
    const { Transformer, Markmap } = window.markmap;
    const transformer = new Transformer();
    const { root } = transformer.transform(mdContent);
    const svg = document.getElementById('mindmapSvg');
    const mm = Markmap.create(svg, { duration: 200, autoFit: true }, root);
    
    document.getElementById('btnTabMap').addEventListener('click', () => {
      document.getElementById('mapView').classList.remove('hidden');
      document.getElementById('listView').classList.add('hidden');
      document.getElementById('btnTabMap').className = 'px-3 py-1.5 bg-indigo-600 text-white rounded-lg shadow-xs';
      document.getElementById('btnTabList').className = 'px-3 py-1.5 bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 rounded-lg';
      mm.fit();
    });

    document.getElementById('btnTabList').addEventListener('click', () => {
      document.getElementById('mapView').classList.add('hidden');
      document.getElementById('listView').classList.remove('hidden');
      document.getElementById('btnTabList').className = 'px-3 py-1.5 bg-indigo-600 text-white rounded-lg shadow-xs';
      document.getElementById('btnTabMap').className = 'px-3 py-1.5 bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 rounded-lg';
    });
  </script>
</body>
</html>`;
  },
};
