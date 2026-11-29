# 会社HPのNext.jsローカル確認

## 起動する

Node.js 24を使用します。PCとスマホの表示は、同じURLをブラウザーで開き、開発者ツールで幅を切り替えて確認できます。

```powershell
npm.cmd ci
npm.cmd run build:next
npm.cmd run preview:next
```

| 確認箇所 | ローカルURL |
|---|---|
| トップ・外部認証資格 | [トップ](http://127.0.0.1:4173/) |
| サービス | [サービス](http://127.0.0.1:4173/service.html) |
| お知らせ | [一覧](http://127.0.0.1:4173/news.html) · [個別記事](http://127.0.0.1:4173/news/news_260616.html) |
| お問い合わせ | [成功を模擬](http://127.0.0.1:4173/form.html) · [配信確認中](http://127.0.0.1:4173/form.html?preview=202) · [503](http://127.0.0.1:4173/form.html?preview=503) · [通信断](http://127.0.0.1:4173/form.html?preview=network) |
| 完了 | [完了画面](http://127.0.0.1:4173/thank.html) |

フォームには架空の連絡先を入力し、確認用チェック欄を選んで操作します。模擬応答はループバック内で完結し、入力内容を保存しません。ブラウザーの開発者ツールでは、フォームの送信先がローカルの模擬URLになっていることを確認できます。

## ビルドと照合

公開版と同じテンプレートを使い続けるため、既存のEleventyビルドをNext.jsの入力生成に使っています。App Routerが全ページを静的生成し、出力工程で既存のhead、本文の属性、画像・PDF・CSS・JSのパスを引き継ぎます。ページ間は通常のリンクで遷移します。既存のさくら向けビルドも引き続き利用できます。

```powershell
npm.cmd run build:next:release
npm.cmd run check:next
```

`build:next` は `out-preview`、`build:next:release` は `out` を生成します。どちらもローカルのビルドです。照合スクリプトの第1引数に移行手順書の `url-mapping.csv`、第2引数にキャプチャ出力先を指定できます。実行前にプレビューサーバーを起動しておきます。

`wrangler.jsonc` はWeb配信用の候補です。既存の問い合わせWorkerとは独立し、静的ファイルと互換URLの応答を担当します。リリース用のフォームは既存のTurnstileと受付Workerを設定したままです。Web配信用Workerは送信リクエストを処理しないため、ローカルではページや応答ヘッダーの確認に使います。

## Cloudflare検証環境

`abroad-o-hp-web-staging` は `out-preview` を配信します。既存ドメインのルートは設定せず、認証を通った利用者にだけ `workers.dev` で応答します。フォームは同じWorkerの模擬応答を使用し、入力の保存やメール送信は行いません。検索除外・キャッシュ禁止・本番受付への送信を防ぐCSPを設定しています。

Cloudflareでの検証は `HP_CHECK_STAGING=1` を設定して `npm.cmd run check:next` を実行します。検証用の認証情報はGit管理外の `.dev.vars.hp-staging.json` に置きます。利用するのはこの環境にだけ発行した `HP_STAGING_PASSWORD` です。Windows PowerShellの実行例です。

```powershell
$env:HP_CHECK_STAGING = '1'
try {
    npm.cmd run check:next -- <URL対照表のパス> <キャプチャ出力先>
} finally {
    Remove-Item Env:HP_CHECK_STAGING
}
```

`?preview=network` のCloudflare上の模擬応答は504です。通信そのものを失敗させた場合の画面は、検証スクリプトが模擬送信リクエストをブラウザー内で中断して確認します。
