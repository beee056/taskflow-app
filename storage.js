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
    }
};
