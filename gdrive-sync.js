/**
 * @file gdrive-sync.js
 * @description ブラウザ・iOSアプリから直接 Google Drive API と通信し、
 * 複数デバイス間でタスクデータを双方向同期するクライアントモジュール
 */

(function () {
    'use strict';

    const DRIVE_FOLDER_NAME = 'TaskFlow';
    const SCOPES = 'https://www.googleapis.com/auth/drive.file';
    const DISCOVERY_DOC = 'https://www.googleapis.com/discovery/v1/apis/drive/v3/rest';

    let tokenClient = null;
    let accessToken = null;
    let tokenExpiresAt = 0;
    let driveFolderId = null;
    let isSyncing = false;
    let syncListeners = [];

    // ローカルストレージからClient IDを取得（またはデフォルト）
    function getClientId() {
        return localStorage.getItem('taskflow_gdrive_client_id') || '';
    }

    function setClientId(clientId) {
        localStorage.setItem('taskflow_gdrive_client_id', clientId.trim());
    }

    function getSavedToken() {
        const token = localStorage.getItem('taskflow_gdrive_token');
        const exp = parseInt(localStorage.getItem('taskflow_gdrive_token_exp') || '0');
        if (token && exp > Date.now()) {
            accessToken = token;
            tokenExpiresAt = exp;
            return token;
        }
        return null;
    }

    function saveToken(token, expiresIn) {
        accessToken = token;
        tokenExpiresAt = Date.now() + (expiresIn * 1000);
        localStorage.setItem('taskflow_gdrive_token', token);
        localStorage.setItem('taskflow_gdrive_token_exp', tokenExpiresAt.toString());
    }

    function clearToken() {
        accessToken = null;
        tokenExpiresAt = 0;
        localStorage.removeItem('taskflow_gdrive_token');
        localStorage.removeItem('taskflow_gdrive_token_exp');
    }

    function notifySyncStatus(status, message) {
        syncListeners.forEach(fn => fn(status, message));
    }

    window.TaskGDrive = {
        getClientId,
        setClientId,

        /**
         * 同期状態のリスナー登録
         * @param {function(string, string)} listener (status: 'idle'|'syncing'|'connected'|'error'|'disconnected', message: string)
         */
        onStatusChange(listener) {
            syncListeners.push(listener);
        },

        /**
         * ログイン状態の確認
         */
        isConnected() {
            return !!(accessToken && tokenExpiresAt > Date.now());
        },

        /**
         * Google Identity Services の初期化
         */
        async init() {
            getSavedToken();
            const clientId = getClientId();
            if (clientId && window.google && window.google.accounts && window.google.accounts.oauth2) {
                try {
                    tokenClient = window.google.accounts.oauth2.initTokenClient({
                        client_id: clientId,
                        scope: SCOPES,
                        callback: async (resp) => {
                            if (resp.error) {
                                console.error('GDrive Auth Error:', resp);
                                notifySyncStatus('error', '認証エラー: ' + resp.error);
                                return;
                            }
                            saveToken(resp.access_token, resp.expires_in || 3599);
                            notifySyncStatus('connected', 'Google Driveに接続しました');
                            await this.ensureFolder();
                            await this.syncAll();
                        },
                    });
                } catch (e) {
                    console.error('GIS init error:', e);
                }
            }
            if (this.isConnected()) {
                notifySyncStatus('connected', 'Google Drive同期有効');
                await this.ensureFolder();
            } else {
                notifySyncStatus('disconnected', '未接続');
            }
        },

        /**
         * Googleアカウントでサインイン（OAuth 2.0 ポップアップ）
         */
        async signIn() {
            const clientId = getClientId();
            if (!clientId) {
                throw new Error('CLIENT_ID_REQUIRED');
            }
            if (!tokenClient) {
                await this.init();
            }
            if (tokenClient) {
                tokenClient.requestAccessToken({ prompt: 'consent' });
            } else {
                throw new Error('GIS_NOT_LOADED');
            }
        },

        /**
         * サインアウト
         */
        signOut() {
            if (accessToken && window.google && window.google.accounts && window.google.accounts.oauth2) {
                window.google.accounts.oauth2.revoke(accessToken, () => {});
            }
            clearToken();
            driveFolderId = null;
            notifySyncStatus('disconnected', 'Google Driveから切断しました');
        },

        /**
         * TaskFlow フォルダの検索または自動作成
         */
        async ensureFolder() {
            if (!this.isConnected()) return null;
            if (driveFolderId) return driveFolderId;

            try {
                // フォルダ検索
                const q = "name = '" + DRIVE_FOLDER_NAME + "' and mimeType = 'application/vnd.google-apps.folder' and trashed = false";
                const res = await fetch('https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q), {
                    headers: { 'Authorization': 'Bearer ' + accessToken }
                });
                const data = await res.json();
                if (data.files && data.files.length > 0) {
                    driveFolderId = data.files[0].id;
                    return driveFolderId;
                }

                // なければフォルダ作成
                const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
                    method: 'POST',
                    headers: {
                        'Authorization': 'Bearer ' + accessToken,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        name: DRIVE_FOLDER_NAME,
                        mimeType: 'application/vnd.google-apps.folder'
                    })
                });
                const folder = await createRes.json();
                driveFolderId = folder.id;
                return driveFolderId;
            } catch (e) {
                console.error('ensureFolder error:', e);
                return null;
            }
        },

        /**
         * Google Drive上のファイル一覧を取得
         */
        async listDriveFiles() {
            if (!this.isConnected()) return [];
            const folderId = await this.ensureFolder();
            if (!folderId) return [];

            try {
                const q = "'" + folderId + "' in parents and mimeType = 'application/json' and trashed = false";
                const res = await fetch('https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) + '&fields=files(id,name,modifiedTime)', {
                    headers: { 'Authorization': 'Bearer ' + accessToken }
                });
                const data = await res.json();
                return data.files || [];
            } catch (e) {
                console.error('listDriveFiles error:', e);
                return [];
            }
        },

        /**
         * Google Driveから指定ファイルをダウンロード
         * @param {string} fileName (例: "タスク一覧")
         */
        async downloadFile(fileName) {
            if (!this.isConnected()) return null;
            const folderId = await this.ensureFolder();
            if (!folderId) return null;

            try {
                const fullName = fileName.endsWith('.json') ? fileName : (fileName + '.json');
                const q = "'" + folderId + "' in parents and name = '" + fullName + "' and trashed = false";
                const listRes = await fetch('https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q), {
                    headers: { 'Authorization': 'Bearer ' + accessToken }
                });
                const listData = await listRes.json();
                if (!listData.files || listData.files.length === 0) return null;

                const fileId = listData.files[0].id;
                const fileRes = await fetch('https://www.googleapis.com/drive/v3/files/' + fileId + '?alt=media', {
                    headers: { 'Authorization': 'Bearer ' + accessToken }
                });
                const content = await fileRes.json();
                return content;
            } catch (e) {
                console.error('downloadFile error:', e);
                return null;
            }
        },

        /**
         * Google Driveに指定ファイルをアップロード / 上書き保存
         * @param {string} fileName (例: "タスク一覧")
         * @param {Object} data ({tasks: [...], snoozed: [...]})
         */
        async uploadFile(fileName, data) {
            if (!this.isConnected()) return false;
            const folderId = await this.ensureFolder();
            if (!folderId) return false;

            try {
                notifySyncStatus('syncing', 'Google Driveへ同期中...');
                const fullName = fileName.endsWith('.json') ? fileName : (fileName + '.json');
                const q = "'" + folderId + "' in parents and name = '" + fullName + "' and trashed = false";
                const listRes = await fetch('https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q), {
                    headers: { 'Authorization': 'Bearer ' + accessToken }
                });
                const listData = await listRes.json();
                const jsonContent = JSON.stringify(data, null, 2);

                if (listData.files && listData.files.length > 0) {
                    // 既存ファイルをPATCH更新
                    const fileId = listData.files[0].id;
                    await fetch('https://www.googleapis.com/upload/drive/v3/files/' + fileId + '?uploadType=media', {
                        method: 'PATCH',
                        headers: {
                            'Authorization': 'Bearer ' + accessToken,
                            'Content-Type': 'application/json'
                        },
                        body: jsonContent
                    });
                } else {
                    // 新規作成 (multipart/related)
                    const boundary = '-------314159265358979323846';
                    const delimiter = "\r\n--" + boundary + "\r\n";
                    const closeDelim = "\r\n--" + boundary + "--";

                    const metadata = {
                        name: fullName,
                        mimeType: 'application/json',
                        parents: [folderId]
                    };

                    const multipartRequestBody =
                        delimiter +
                        'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
                        JSON.stringify(metadata) +
                        delimiter +
                        'Content-Type: application/json\r\n\r\n' +
                        jsonContent +
                        closeDelim;

                    await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
                        method: 'POST',
                        headers: {
                            'Authorization': 'Bearer ' + accessToken,
                            'Content-Type': 'multipart/related; boundary=' + boundary
                        },
                        body: multipartRequestBody
                    });
                }
                notifySyncStatus('connected', 'Google Driveと同期完了');
                return true;
            } catch (e) {
                console.error('uploadFile error:', e);
                notifySyncStatus('error', 'Google Drive同期失敗');
                return false;
            }
        },

        /**
         * 全ファイルの双方向同期
         */
        async syncAll() {
            if (!this.isConnected() || isSyncing) return;
            isSyncing = true;
            notifySyncStatus('syncing', 'クラウドと同期中...');

            try {
                const driveFiles = await this.listDriveFiles();
                for (const df of driveFiles) {
                    const baseName = df.name.replace(/\.json$/, '');
                    const cloudData = await this.downloadFile(baseName);
                    if (cloudData && window.TaskStorage) {
                        const local = await window.TaskStorage.getFile(baseName);
                        // クラウドデータでローカルを更新（またはマージ）
                        if (cloudData.tasks && cloudData.tasks.length > 0) {
                            await window.TaskStorage.saveFile(baseName, cloudData, false);
                        }
                    }
                }
                notifySyncStatus('connected', '全デバイスと同期完了');
            } catch (e) {
                console.error('syncAll error:', e);
                notifySyncStatus('error', '同期中にエラーが発生しました');
            } finally {
                isSyncing = false;
            }
        }
    };
})();
