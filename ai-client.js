/**
 * @file ai-client.js
 * @description TaskFlow クライアント用 AI 呼び出しモジュール
 */

(function () {
  const MODELS = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-flash-latest"];

  /**
   * Gemini API を呼び出す共通関数
   * @param {string} prompt プロンプト文字列
   * @param {string} [systemInstruction=""] システムインストラクション
   * @returns {Promise<string>} 生成されたテキスト（失敗時は空文字列）
   */
  async function callGemini(prompt, systemInstruction = "") {
    const apiKey = window.TaskStorage && window.TaskStorage.getApiKey ? window.TaskStorage.getApiKey() : null;
    if (!apiKey) {
      return "";
    }

    for (const modelName of MODELS) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
        const payload = {
          contents: [{ role: "user", parts: [{ text: prompt }] }],
        };
        if (systemInstruction) {
          payload.systemInstruction = { parts: [{ text: systemInstruction }] };
        }

        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        if (!response.ok) {
          console.warn(`Model ${modelName} failed with status ${response.status}`);
          continue; // 次のモデルを試す
        }

        const data = await response.json();
        if (data && data.candidates && data.candidates.length > 0) {
          const content = data.candidates[0].content;
          if (content && content.parts && content.parts.length > 0) {
            return content.parts[0].text;
          }
        }
      } catch (err) {
        console.warn(`Model ${modelName} fetch error:`, err);
      }
    }

    return "";
  }

  /**
   * サブタスク生成（フォールバック用）
   * @param {string} taskText タスク文字列
   * @returns {string[]} サブタスク配列
   */
  function generateSubtasks(taskText) {
    const cleaned = taskText.replace(/\[ \]/g, "").replace(/\[x\]/g, "").trim();
    if (["提案", "資料", "プレゼン", "スライド"].some(w => cleaned.includes(w))) {
      return [
        "1. 目的とターゲット層の明確化・要件整理",
        "2. 必要なデータや事例のリサーチ・素材集め",
        "3. スライドのアウトライン・ストーリー構成案作成",
        "4. 初稿スライドの作成・図解化",
        "5. レビュー依頼とフィードバックの反映"
      ];
    } else if (["開発", "実装", "作成", "アプリ", "機能", "ツール"].some(w => cleaned.includes(w))) {
      return [
        "1. 仕様と要件の定義（インプット・アウトプット整理）",
        "2. アーキテクチャ選定とディレクトリ設計",
        "3. コア機能のプロトタイプ実装",
        "4. エラー処理・エッジケース対応とUI調整",
        "5. 動作確認テストとドキュメント作成"
      ];
    } else if (["会議", "ミーティング", "面談", "打ち合わせ"].some(w => cleaned.includes(w))) {
      return [
        "1. アジェンダの作成と事前配布資料の準備",
        "2. 参加者への事前リマインドと出欠確認",
        "3. ミーティング実施と論点・ネクストアクションの整理",
        "4. 議事録の作成と関係者への共有"
      ];
    } else if (["調査", "リサーチ", "比較", "選定"].some(w => cleaned.includes(w))) {
      return [
        "1. 調査目的と評価基準（コスト、機能、納期等）の設定",
        "2. 主要な候補（3〜5件）のピックアップ",
        "3. メリット・デメリットと価格の比較表作成",
        "4. 最終的な推奨案のまとめ"
      ];
    } else {
      return [
        `1. 『${cleaned}』のゴールと完了条件の定義`,
        `2. 『${cleaned}』に必要な情報・素材の収集`,
        `3. 実作業の進行と第1版の作成`,
        `4. 最終確認・チェックと関係者への報告`
      ];
    }
  }

  /**
   * テキストからのタスク抽出（フォールバック用）
   * @param {string} text テキスト
   * @returns {string[]} タスク配列
   */
  function extractTasksFromText(text) {
    const lines = text.split("\n").map(line => line.trim()).filter(line => line.length > 0);
    let tasks = [];
    for (const line of lines) {
      const cleaned = line.replace(/^[-*・0-9.、)）\s]+/, "").trim();
      if (cleaned) {
        tasks.push(cleaned);
      }
    }
    if (tasks.length === 0 && text) {
      tasks = [text.trim()];
    }
    return tasks;
  }

  window.TaskAI = {
    callGemini,

    /**
     * タスク分解: テキスト → サブタスク配列
     * @param {string} taskText 分解するタスクのテキスト
     * @returns {Promise<string[]>} サブタスクの配列
     */
    async decompose(taskText) {
      try {
        const prompt = `大タスク: 『${taskText}』\n\nこの大タスクを、具体的で即実行可能な3〜5個のサブタスク（ステップ）にMECEに分解してください。\n各サブタスクは「1. 〇〇」「2. 〇〇」のように番号付きの簡潔な1文にしてください。\n\n出力形式: JSON配列のみ（Markdown記法なし）\n例: ["1. 要件とゴールの明確化", "2. 必要素材と情報の収集", "3. 初版の作成とレビュー", "4. 最終修正と関係者への共有"]\n`;
        const aiRes = await callGemini(prompt, "JSON配列形式のみを出力してください。");
        if (aiRes) {
          try {
            const cleaned = aiRes.trim().replace(/^```(?:json)?/, "").replace(/```$/, "").trim();
            const subtasks = JSON.parse(cleaned);
            if (Array.isArray(subtasks)) {
              return subtasks;
            }
          } catch (e) {
            console.warn("Decompose parse error:", e);
          }
        }
      } catch (e) {
        console.warn("Decompose fetch error:", e);
      }
      return generateSubtasks(taskText);
    },

    /**
     * テキストからタスク抽出
     * @param {string} text 抽出元のテキスト
     * @returns {Promise<string[]>} 抽出されたタスクの配列
     */
    async extract(text) {
      try {
        const prompt = `以下の会議メモ・チャット・文章から、実行すべきToDoタスク（アクションアイテム）だけを抽出してください。\n無駄な雑談や挨拶は省き、担当者や期日があれば含めて簡潔なタスク一覧にしてください。\n\n文章:\n${text}\n\n出力形式: JSON配列のみ（例: ["タスク1", "タスク2", "タスク3"]）\n`;
        const aiRes = await callGemini(prompt, "JSON配列形式のみを出力してください。");
        if (aiRes) {
          try {
            const cleaned = aiRes.trim().replace(/^```(?:json)?/, "").replace(/```$/, "").trim();
            const tasks = JSON.parse(cleaned);
            if (Array.isArray(tasks)) {
              return tasks;
            }
          } catch (e) {
            console.warn("Extract parse error:", e);
          }
        }
      } catch (e) {
        console.warn("Extract fetch error:", e);
      }
      return extractTasksFromText(text);
    },

    /**
     * 日報生成
     * @param {Array} tasks タスクの配列
     * @param {string} title 日報のタイトル
     * @returns {Promise<string>} 生成された日報のテキスト
     */
    async dailyReport(tasks, title = "業務") {
      let completed = [];
      let incompleted = [];

      function extractItems(items, indent = "") {
        for (const t of items) {
          const text = t.text || "";
          if (text) {
            if (t.completed) {
              completed.push(`${indent}- ${text}`);
            } else {
              incompleted.push(`${indent}- ${text}`);
            }
          }
          if (t.children && Array.isArray(t.children)) {
            extractItems(t.children, indent + "  ");
          }
        }
      }
      extractItems(tasks || []);

      const completedStr = completed.length > 0 ? completed.join("\n") : "（本日の完了タスクなし）";
      const incompletedStr = incompleted.length > 0 ? incompleted.join("\n") : "（すべてのタスク完了）";

      try {
        const prompt = `以下のタスクリストと完了実績をもとに、上司やチームに提出できる高品質で丁寧な「業務日報」を作成してください。\n\n対象業務: ${title}\n完了したタスク:\n${completedStr}\n\n未完了・進行中のタスク:\n${incompletedStr}\n\n出力形式:\n【業務日報】 YYYY年MM月DD日\n作成者: 業務担当\n\n■ 本日の業務実績\n（完了した内容を具体的に整理）\n\n■ 進行中および明日のネクストアクション\n（未完了タスクをもとに次に進めるべきこと）\n\n■ 所感・課題・今後の対策\n（実務的な気づきと改善点）\n`;
        const aiRes = await callGemini(prompt, "あなたは優秀なビジネスコンサルタント兼秘書です。簡潔で論理的、実用的なビジネス日報を作成してください。");
        if (aiRes) {
          return aiRes;
        }
      } catch (e) {
        console.warn("DailyReport fetch error:", e);
      }

      // フォールバック
      const today = new Date();
      const todayStr = `${today.getFullYear()}年${today.getMonth() + 1}月${today.getDate()}日`;
      return `【業務日報】 ${todayStr}\n対象: ${title}\n\n■ 完了タスク\n` +
        completed.map(c => `・ ${c.replace(/^- /, "")}`).join("\n") +
        `\n\n■ 明日の予定\n` +
        incompleted.map(inc => `・ ${inc.replace(/^- /, "")}`).join("\n");
    },

    /**
     * 優先度ソート (アイゼンハワーマトリクス)
     * @param {Array} tasks タスクの配列
     * @returns {Promise<string[]>} ソートされたタスク文字列の配列
     */
    async prioritySort(tasks) {
      const taskTexts = (tasks || []).map(t => t.text || "").filter(t => t.trim() !== "");
      try {
        const prompt = `以下のタスク一覧を分析し、アイゼンハワーマトリクス（緊急度×重要度の4象限）に従って優先度順に並び替えてください。\n各タスクの先頭に適切なタグ（#緊急 🔥、#重要 ⭐️、#今日中 👥、#隙間時間 🌱）を付与してください。\n\nタスク一覧:\n${taskTexts.join("\n")}\n\n出力はJSON配列形式で、純粋な文字列配列のみを返してください。\n例: ["#緊急 🔥 バグ修正", "#重要 ⭐️ 企画書作成", "#今日中 👥 メール返信", "#隙間時間 🌱 デスク整理"]\n`;
        const aiRes = await callGemini(prompt, "JSON配列のみを出力してください。Markdownバッククォートは不要です。");
        if (aiRes) {
          try {
            const cleaned = aiRes.trim().replace(/^```(?:json)?/, "").replace(/```$/, "").trim();
            const sortedList = JSON.parse(cleaned);
            if (Array.isArray(sortedList)) {
              return sortedList;
            }
          } catch (e) {
            console.warn("PrioritySort parse error:", e);
          }
        }
      } catch (e) {
        console.warn("PrioritySort fetch error:", e);
      }

      // フォールバック
      const high = taskTexts.filter(t => ["急", "締切", "バグ", "連絡"].some(w => t.includes(w))).map(t => `#緊急 🔥 ${t}`);
      const highOriginals = high.map(h => h.replace("#緊急 🔥 ", ""));
      const low = taskTexts.filter(t => !highOriginals.includes(t)).map(t => `#重要 ⭐️ ${t}`);
      return [...high, ...low];
    },

    /**
     * ブレスト (アイデア4つ提案)
     * @param {string} taskText タスク文字列
     * @returns {Promise<string[]>} アイデアの配列
     */
    async brainstorm(taskText) {
      try {
        const prompt = `タスク: 『${taskText}』\n\nこのタスクを成功させるために、見落としがちなリスク、独自の差別化アイデア、効率化（タイパ短縮）のための具体的アクションを4つ提案してください。\n\n出力形式: JSON配列のみ（Markdown記法なし）\n例:\n[\n  "💡 【差別化】 独自の分析データや具体的事例を盛り込む",\n  "⚠️ 【リスクヘッジ】 事前にステークホルダーの合意を取っておく",\n  "⚡ 【タイパ短縮】 既存テンプレートを活用して骨子を15分で組む",\n  "👥 【協力】 専門メンバーに部分レビューを依頼する"\n]\n`;
        const aiRes = await callGemini(prompt, "JSON配列形式のみを出力してください。");
        if (aiRes) {
          try {
            const cleaned = aiRes.trim().replace(/^```(?:json)?/, "").replace(/```$/, "").trim();
            const ideas = JSON.parse(cleaned);
            if (Array.isArray(ideas)) {
              return ideas;
            }
          } catch (e) {
            console.warn("Brainstorm parse error:", e);
          }
        }
      } catch (e) {
        console.warn("Brainstorm fetch error:", e);
      }

      // フォールバック
      return [
        `💡 【差別化】 『${taskText}』に他社が真似できない独自の価値を加える`,
        `⚠️ 【リスクヘッジ】 途中で遅延しないための事前確認を行う`,
        `⚡ 【タイパ短縮】 テンプレ活用で作業時間を半分にする`,
        `👥 【協力】 チームや外部AIに任せられる部分を切り出す`
      ];
    },

    /**
     * スケジュール逆算
     * @param {Array} tasks タスクの配列
     * @returns {Promise<string[]>} 逆算されたスケジュールの配列
     */
    async scheduleReverse(tasks) {
      const taskTexts = (tasks || []).map(t => t.text || "").filter(t => t.trim() !== "");
      try {
        const prompt = `以下のタスク一覧から、最終目標を達成するためのスケジュールを逆算し、マイルストーンとして抽出してください。\n\nタスク一覧:\n${taskTexts.join("\n")}\n\n出力形式: JSON配列のみ（Markdown記法なし）\n`;
        const aiRes = await callGemini(prompt, "JSON配列形式のみを出力してください。");
        if (aiRes) {
          try {
            const cleaned = aiRes.trim().replace(/^```(?:json)?/, "").replace(/```$/, "").trim();
            const schedule = JSON.parse(cleaned);
            if (Array.isArray(schedule)) {
              return schedule;
            }
          } catch (e) {
            console.warn("ScheduleReverse parse error:", e);
          }
        }
      } catch (e) {
        console.warn("ScheduleReverse fetch error:", e);
      }

      // フォールバック
      return taskTexts.map((t, i) => `Step ${i + 1}: ${t}`);
    }
  };
})();
