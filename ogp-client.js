/**
 * @fileoverview クライアントサイド OGP (Open Graph Protocol) 取得モジュール
 * ブラウザから CORS プロキシ経由でウェブページの OGP 情報を取得します。
 */

(function (global) {
  'use strict';

  /**
   * 正規表現用エスケープ関数
   * @param {string} string - エスケープする文字列
   * @returns {string} エスケープ後の文字列
   */
  function escapeRegex(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * HTML エンティティをデコードする
   * @param {string} text - デコード対象文字列
   * @returns {string} デコード後の文字列
   */
  function decodeHtmlEntities(text) {
    if (!text || typeof text !== 'string') {
      return '';
    }
    const entities = {
      '&amp;': '&',
      '&lt;': '<',
      '&gt;': '>',
      '&quot;': '"',
      '&#39;': "'",
      '&apos;': "'",
      '&nbsp;': ' ',
    };
    return text
      .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/gi, function (match) {
        return entities[match.toLowerCase()] || match;
      })
      .replace(/&#(\d+);/g, function (_, dec) {
        try {
          return String.fromCharCode(parseInt(dec, 10));
        } catch (e) {
          return _;
        }
      })
      .replace(/&#x([0-9a-f]+);/gi, function (_, hex) {
        try {
          return String.fromCharCode(parseInt(hex, 16));
        } catch (e) {
          return _;
        }
      });
  }

  /**
   * HTML 文字列からメタタグの content を抽出する
   * @param {string} html - 対象の HTML 文字列
   * @param {string} nameOrProperty - 検索する property または name 属性値 (例: "og:title")
   * @returns {string|null} 抽出されたコンテンツ文字列、存在しない場合は null
   */
  function getMetaContent(html, nameOrProperty) {
    if (!html || typeof html !== 'string') {
      return null;
    }
    const escaped = escapeRegex(nameOrProperty);
    // パターン1: <meta ... property="og:title" ... content="値" ...>
    const pattern1 = new RegExp(
      '<meta\\s+(?:[^>]*?\\s+)?(?:property|name)=["\']' + escaped + '["\'][^>]*?content=["\']([^"\']*)["\']',
      'i'
    );
    // パターン2: <meta ... content="値" ... property="og:title" ...>
    const pattern2 = new RegExp(
      '<meta\\s+(?:[^>]*?\\s+)?content=["\']([^"\']*)["\'][^>]*?(?:property|name)=["\']' + escaped + '["\']',
      'i'
    );

    const match = html.match(pattern1) || html.match(pattern2);
    if (match && match[1] !== undefined) {
      return decodeHtmlEntities(match[1].trim());
    }
    return null;
  }

  /**
   * HTML 文字列から <title> タグの内容を抽出する
   * @param {string} html - 対象の HTML 文字列
   * @returns {string|null} 抽出されたタイトル、存在しない場合は null
   */
  function getTitleContent(html) {
    if (!html || typeof html !== 'string') {
      return null;
    }
    const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (match && match[1] !== undefined) {
      return decodeHtmlEntities(match[1].trim());
    }
    return null;
  }

  /**
   * URL の OGP (Open Graph Protocol) 情報を取得する
   * @param {string} url - 対象 URL
   * @returns {Promise<{title: string, image: string|null, description: string|null, url: string}>}
   */
  async function getOGP(url) {
    const fallbackResult = {
      title: typeof url === 'string' ? url : '',
      image: null,
      description: null,
      url: typeof url === 'string' ? url : '',
    };

    if (!url || typeof url !== 'string') {
      return fallbackResult;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(function () {
      controller.abort();
    }, 5000);

    try {
      // CORS プロキシ (allorigins) を経由して HTML を取得
      const proxyUrl = 'https://api.allorigins.win/get?url=' + encodeURIComponent(url);
      const response = await fetch(proxyUrl, {
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!response.ok) {
        throw new Error('HTTP error: ' + response.status);
      }

      const data = await response.json();
      const html = data && typeof data.contents === 'string' ? data.contents : '';

      if (!html) {
        return fallbackResult;
      }

      // タイトルの取得: og:title -> <title> -> url
      const ogTitle = getMetaContent(html, 'og:title');
      const tagTitle = getTitleContent(html);
      const title = ogTitle || tagTitle || url;

      // 画像の取得: og:image (相対URLなら絶対URLに解決)
      let image = getMetaContent(html, 'og:image');
      if (image) {
        try {
          image = new URL(image, url).href;
        } catch (e) {
          // URL 解決失敗時はそのまま使用
        }
      }

      // 説明文の取得: og:description -> description
      const description = getMetaContent(html, 'og:description') || getMetaContent(html, 'description');

      return {
        title: title,
        image: image || null,
        description: description || null,
        url: url,
      };
    } catch (error) {
      clearTimeout(timeoutId);
      // タイムアウトや CORS プロキシ障害などのエラー時はフォールバックを返す
      console.warn('OGP 取得エラー:', url, error);
      return fallbackResult;
    }
  }

  // グローバルオブジェクトに公開 (ブラウザ window / globalThis)
  const TaskOGP = {
    getOGP: getOGP,
  };

  if (typeof window !== 'undefined') {
    window.TaskOGP = TaskOGP;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.TaskOGP = TaskOGP;
  }
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this);
