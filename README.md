# Bicycle Party Calendar

筑波大学 Art Design Produce（ADP）の授業プロジェクトで使用する、自転車イベントの投稿・閲覧カレンダーです。[Shift2Bikes](https://www.shift2bikes.org/) のオープンソースプロジェクト [shift-docs](https://github.com/shift-org/shift-docs) をベースに、日本語化と運用環境向けの調整を行っています。

## 主な機能

- 自転車イベントの一覧・詳細表示、検索
- イベントの投稿、確認メールを使った公開・編集・削除
- お気に入り、タグ、iCalendar（ICS）配信
- Hugo によるコンテンツページと Vue によるカレンダー UI
- SQLite（ローカル）と MySQL（本番）に対応した Node.js API

## 技術構成

| 領域 | 主な技術 | ディレクトリ |
| --- | --- | --- |
| コンテンツサイト | Hugo | `site/` |
| カレンダー UI | Vue 3、Vite | `cal/` |
| API | Node.js、Express、Knex | `app/` |
| 開発ツール | Node.js | `tools/` |
| コンテナ環境 | Docker Compose、Nginx、MySQL | `services/` |

## ローカル開発

### 必要なもの

- Node.js 24
- npm

リポジトリのルートで次を実行します。

```sh
npm ci
npm run dev
```

起動後、[http://localhost:3080](http://localhost:3080) を開いてください。Hugo、Vue、Node.js API が同時に起動します。

動作確認用のイベントを追加する場合は、別のターミナルで次を実行します。

```sh
npm run -w tools make-fake-events
```

ローカル環境では確認メールを実際には送信せず、イベント公開用リンクをターミナルへ出力します。

### よく使うコマンド

```sh
npm run dev                         # ローカル開発サーバーを起動
npm test                            # API のテストを実行
npm run build                       # Hugo と Vue を本番向けにビルド
npm run -w tools make-fake-events   # 動作確認用イベントを作成
npm run -w tools new-ethereal-cfg   # Ethereal のテスト用メール設定を作成
npm run -w tools preview            # 本番 API を使ってローカル表示
```

> [!CAUTION]
> `npm run -w tools preview` は本番 API に接続します。この状態で作成したイベントは公開環境に反映されます。

## Docker を使った開発

Nginx、MySQL、Node.js を本番に近い構成で動かす場合は Docker を使用できます。

```sh
./shift up
./shift mysql-pipe < services/db/seed/setup.sql  # 初回のみ
```

[https://localhost:4443/](https://localhost:4443/) へアクセスします。自己署名証明書を使用するため、ブラウザに警告が表示されることがあります。

```sh
./shift logs node       # API のログを表示
./shift attach node     # Node.js コンテナへ接続
./shift down            # コンテナを停止
./shift help            # 利用可能なコマンドを表示
```

設定値は `secrets.example` と `shift.overrides.production` を参考に、それぞれ Git 管理対象外の `secrets` と `shift.overrides` に用意します。認証情報はコミットしないでください。

## ビルドとデプロイ

### 通常ビルド

```sh
npm run build
```

生成物は `bin/dist/` に出力されます。

### 筑波大学芸術系サーバー

```sh
npm run build:geijutsu
```

生成物は `bin/geijutsu-public/` に出力されます。GitHub Actions は `main` ブランチへの push または手動実行で、この内容を SFTP デプロイします。GitHub Environment、Secrets、手動アップロードの設定は [芸術系サーバーへのデプロイ手順](docs/GEIJUTSU_DEPLOY.md) を参照してください。

### GCPバックエンド

Cloud Run・Cloud SQL・Cloud StorageでAPIを動かす構成を追加しています。初回構築、GitHub連携、大学サイトでのブランチ検証と復元は [GCPデプロイ手順](docs/GCP_DEPLOY.md) を参照してください。

## ディレクトリ構成

```text
.
├── app/        # Express API、データモデル、テスト
├── cal/        # Vue 製カレンダー UI
├── docs/       # 運用・設計ドキュメント
├── services/   # Nginx、MySQL などのコンテナ設定
├── site/       # Hugo のコンテンツ、テーマ、静的ファイル
├── tools/      # 開発・ビルド補助スクリプト
├── shift       # Docker 環境の操作スクリプト
└── package.json
```

詳細は [プロジェクト構成](docs/STRUCTURE.md)、[データベース](docs/DATABASE.md)、[API](docs/CALENDAR_API.md)、[運用・保守](docs/MAINTENANCE.md) を参照してください。

## コントリビューション

コードやデザインの変更は Pull Request で提案してください。文章や固定ページは `site/content/` 以下の Markdown を編集します。詳細は [更新ガイド](docs/UPDATING.md) を参照してください。

変更前に `npm test` を実行し、フロントエンドを変更した場合は `npm run build` も確認してください。

## ライセンス

[MIT License](LICENSE.md)
