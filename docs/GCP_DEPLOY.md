# GCPでのAPI公開と大学サイトでの検証

フロント（Hugo・Vue）は大学サーバーに残し、Node.js APIをCloud Runで動かします。
この手順は `feature/gcp-cloud-run` での検証から `main` への統合までを対象にします。
GCP上の作業はCloud Shellでも実施できます。リソース作成には課金の有効なプロジェクトが必要です。

```mermaid
flowchart LR
  Browser[ブラウザ] --> University[大学サーバー Hugo / Vue]
  Browser --> Run[Cloud Run Node.js API]
  Run --> SQL[Cloud SQL MySQL]
  Run --> Storage[非公開 Cloud Storage]
  Run --> SMTP[大学メール SMTP 確認メール]
  GitHub[GitHub Actions] --> Build[Cloud Build / Artifact Registry]
  Build --> Run
  GitHub --> University
```

## 最初に決める入力値

| 入力 | 内容 |
| --- | --- |
| `GCP_PROJECT_ID` | 課金を有効化したプロジェクトのID。表示名とは別です |
| `SMTP_HOST` | 大学メールのSMTP送信サーバー（ホスト名） |
| `SMTP_PORT` | SMTPポート（通常 `587` または `465`。未設定時は `587`） |
| `SMTP_USER` | 大学メールのSMTPログインユーザー名 |
| `MAIL_FROM` | 送信元メールアドレス（省略時は `SMTP_USER` と同じ） |
| `GITHUB_REPOSITORY` | 自分のフォークの `owner/repository`。上流のshift-orgではありません |
| `GITHUB_REPOSITORY_ID` / `GITHUB_OWNER_ID` | GitHub APIで取得する数値ID |
| 公開サイトURL | `https://www.geijutsu.tsukuba.ac.jp/~bicycleparty/` |

APIにはGoogleが発行する `https://…run.app` を使用します。独自ドメインは不要です。
Railwayのデータは移行せず、GCPの新規DBで開始します。Railwayは切り戻し用に維持します。
GCP検証中の投稿はRailwayへ同期されません。

## 1. 構築前の準備

1. Google Cloud Consoleでプロジェクトを作成または選択し、課金を有効にします。
2. Billingの「予算とアラート」で月額予算と50%・90%・100%の通知先を設定します。予算通知は自動停止ではありません。
3. 料金計算ツールで下記構成を見積もります。特にCloud SQLはAPIへのアクセスがない間も稼働費が発生します。
4. Cloud Shellを開き、自分のリポジトリをcloneし、作業ブランチへ切り替えます。未pushのコードはCloud Shellにはありません。公開前の変更も含むため、レビューしてからブランチをpushしてください。

```bash
git clone https://github.com/YOUR_OWNER/YOUR_REPOSITORY.git
cd YOUR_REPOSITORY
git switch feature/gcp-cloud-run
export GCP_PROJECT_ID='YOUR_PROJECT_ID'
export GCP_REGION='asia-northeast1'
export SMTP_HOST='YOUR_SMTP_HOST'
export SMTP_PORT='587'
export SMTP_USER='YOUR_SMTP_USER'
export MAIL_FROM='YOUR_UNIVERSITY_EMAIL'
gcloud config set project "$GCP_PROJECT_ID"
gcloud auth list
```

ローカルで実行する場合はgcloud CLIをインストールし、`gcloud auth login` を実行します。
Cloud Shellにはgcloudが用意されています。サービスアカウントのJSON鍵は不要です。
初回の構築はプロジェクト管理権限を持つ担当者が実行します。以後のCIは専用アカウントを使います。

## 2. インフラ作成

```bash
bash deploy/gcp/bootstrap.sh
```

このスクリプトはAPIの有効化、サービスアカウント、Artifact Registry、Cloud SQL、バケット、Secret Managerの空のシークレットを作成します。
再実行時は既存リソースの作成をスキップします。既存SQLインスタンスのサイズ・バージョン変更やデータ削除は行いません。
既存リソースが同名である場合は、設定が次の表と一致することをConsoleで確認してください。

| リソース | 初期設定 |
| --- | --- |
| Cloud Run `bicycleparty-api` | 東京、1 vCPU、512 MiB、最小0・最大2インスタンス、同時実行10 |
| Cloud SQL `bicycleparty-db` | MySQL 8.4 / Enterprise、`db-f1-micro`（最小構成）、単一ゾーン、SSD 10 GB |
| DB `bicycleparty` | utf8mb4 / utf8mb4_unicode_ci、InnoDB |
| Cloud Storage `PROJECT_ID-bicycleparty-images` | 東京、非公開、均一なアクセス制御、バージョニング、旧版30日保持 |
| Cloud Storage `PROJECT_ID-bicycleparty-build-source` | Cloud Buildへのソースアップロード用、非公開 |
| Artifact Registry `bicycleparty` | 東京、Docker形式 |

Cloud SQLの公開IPはCloud SQL連携経由で使用します。許可ネットワークは追加しません。
Cloud Runからの接続先は `/cloudsql/PROJECT_ID:asia-northeast1:bicycleparty-db` です。
日次バックアップは18:00 UTC（翌03:00 JST）開始、7世代保持、バイナリログを有効にします。
ConsoleでPITRが有効であることも確認してください。削除保護は有効にしています。
共有CPU・単一ゾーンのため高可用性構成ではありません。負荷増加時はDBサイズを変更します。

### SQLユーザーとシークレットの登録

パスワードやAPIキーをGit、GitHub Variables、コマンド履歴に残さないため、Consoleで登録します。

1. Cloud SQL → `bicycleparty-db` → ユーザーで、組み込み認証のユーザー `bicycleparty` を作成し、強いパスワードを設定します。
2. Secret Manager → `bicycleparty-db-password` に、そのパスワードを新しいバージョンとして登録します。
3. Secret Manager → `bicycleparty-smtp-pass` に、大学メールのSMTPパスワードを新しいバージョンとして登録します。
4. 大学メールの `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `MAIL_FROM` が学外からの送信に利用できることを確認します。

実行用SAはDB接続・画像オブジェクト操作・必要なシークレット読取、初期化用SAはDB接続とシークレット読取を担当します。
デプロイ用SAはCloud Run更新・Job実行・Cloud Build実行と関連アカウントの利用、ビルド用SAはイメージ登録・ソース読取・ログ出力を担当します。
今回のSQLユーザーは初期化と実行で共通です。既存テーブルの破壊的変更は自動実行しません。

## 3. 初回API公開

リポジトリのルートで実行します。Cloud Buildを使うので手元のDockerは不要です。

```bash
bash deploy/gcp/deploy.sh
```

処理順はイメージビルド → 初期化Job → 候補リビジョン → ヘルスチェック → トラフィック切り替えです。
初回のみAPI URL取得用の非公開リビジョンを作成し、正しいURLを設定したリビジョンへ更新します。
DB初期化は不足テーブルの作成だけを行います。サービス起動時にはテーブル作成を行いません。
初回公開に成功したら、管理者が公開アクセスを許可します。CIにはIAMポリシー変更権限を持たせません。

```bash
gcloud run services add-iam-policy-binding bicycleparty-api \
  --project "$GCP_PROJECT_ID" --region "$GCP_REGION" \
  --member=allUsers --role=roles/run.invoker
API_URL=$(gcloud run services describe bicycleparty-api \
  --project "$GCP_PROJECT_ID" --region "$GCP_REGION" --format='value(status.url)')
curl --fail "$API_URL/healthz"
```

組織ポリシーで `allUsers` が禁止されている場合は管理者による対応が必要です。
現在のフロントは公開APIにアクセスする設計のため、ブラウザ側にGoogle認証を追加して回避する方式には変更しません。

### 実行時設定

| 変数 | 意味 |
| --- | --- |
| `PORT` | Cloud Runから注入。ローカルは `NODE_PORT`、未設定時3080 |
| `NODE_ENV=production` | 編集URLなどをログに出さない |
| `AUTO_INITIALIZE_DB=false` | 起動時はDB・テーブル存在確認のみ |
| `MYSQL_SOCKET_PATH` | Cloud SQL Unixソケット。未設定時は既存TCP設定 |
| `MYSQL_ENGINE` | テーブル作成時のストレージエンジン（Cloud SQL向けに `InnoDB` を指定） |
| `MYSQL_HOST`, `MYSQL_PORT` | ローカル・Docker用TCP設定 |
| `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD` | DB名・ユーザー・Secret Managerのパスワード |
| `GCS_BUCKET` | GCP画像バケット。未設定なら従来のローカル保存 |
| `PUBLIC_SITE_URL` | 大学の公開URL。`/~bicycleparty/` を含む |
| `PUBLIC_API_URL` | Cloud Run URL＋`/api/`。APIの前後ページリンクやICSリンクに使用 |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | 大学メールのSMTP接続先。`SMTP_SECURE` 省略時は465番のみ自動true |
| `SMTP_USER` / `SMTP_PASS` | SMTP認証ユーザーとSecret Managerのパスワード |
| `MAIL_FROM` / `MAIL_REPLY_TO` | 送信元・返信先・運営宛コピーのアドレス（省略時は `SMTP_USER`） |

既存の `/api/*.php` と画像URLの形式は維持します。`/healthz` を追加しています。
画像URLのリビジョン番号は既存仕様と同様にキャッシュ更新用で、取得対象は最新画像です。
画像は公開API経由で配信しますが、バケット自体には公開権限を付けません。

### フォーク元（`shift-org/shift-docs`）追従のための分離構成

上流のバックエンド更新を取り込みやすくするため、GCP固有処理は `app/gcp/` と `deploy/gcp/` に隔離しています。

- **独立ファイル（上流と競合しない）**: `app/gcp/server.js`（Cloud Run起動・CORS・`/healthz`・`/eventimages`・`appEndpoints` のラップ）、`app/gcp/init-db.js`、`app/gcp/verify-db.js`、`app/gcp/storage.js`、`app/gcp/applyConfig.js`、`app/gcp/patchEmailer.js`、`deploy/gcp/*`
- **上流ファイルへの最小フック（計6ファイル＋`app/package.json`）**: `app/config.js`（1行）、`app/db.js`（`socketPath` 分岐）、`app/models/tables.js`（`config.db.engine`）、`app/uploader.js`（`gcp/storage.write` 委譲）、`app/emailer.js`（1行）、`app/nunjucks.js`（`__dirname` 相対化）
- 上流の `app/app.js`・`app/appEndpoints.js`・`app/endpoints/*`・`app/models/calDaily.js` などは原則そのまま維持します。

## 4. GitHub認証の準備

GitHubの認証済みCLI、またはREST APIで自分のリポジトリ情報の数値IDを確認します。
次は公開リポジトリ向けの例です。非公開の場合は認証済みの `gh api` を使ってください。

```bash
export GITHUB_REPOSITORY='YOUR_OWNER/YOUR_REPOSITORY'
curl --fail --silent "https://api.github.com/repos/$GITHUB_REPOSITORY" \
  | python3 -c 'import json,sys; d=json.load(sys.stdin); print("Repository ID:",d["id"]); print("Owner ID:",d["owner"]["id"])'
export GITHUB_REPOSITORY_ID='YOUR_NUMERIC_REPOSITORY_ID'
export GITHUB_OWNER_ID='YOUR_NUMERIC_OWNER_ID'
bash deploy/gcp/github-identity.sh
```

認証対象は指定した数値IDのリポジトリと所有者、`main` または `feature/gcp-cloud-run` に限定します。
GitHub Settings → Environmentsで `gcp-production` を作成し、Variablesを登録します。

| Environment Variable | 値 |
| --- | --- |
| `GCP_PROJECT_ID` | 使用するプロジェクトID |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | スクリプトが出力するProvider名 |
| `GCP_DEPLOY_SERVICE_ACCOUNT` | スクリプトが出力するデプロイ用SA |
| `SMTP_HOST` | 大学メールのSMTPホスト名 |
| `SMTP_PORT` | SMTPポート（例: `587` または `465`） |
| `SMTP_USER` | SMTPログインユーザー名 |
| `MAIL_FROM` | 送信元メールアドレス（省略時は `SMTP_USER`） |

`gcp-production` の許可ブランチは `main` と `feature/gcp-cloud-run` にします。
大学サーバー用 `artwork-production` も同じ2ブランチを許可します。
大学の `SFTP_PASSWORD` と `SFTP_HOST_KEY` は従来どおりEnvironmentまたはRepository Secretsに置きます。
Googleのサービスアカウント鍵、DBパスワード、SMTPパスワードをGitHubへコピーする必要はありません。

## 5. 作業ブランチを大学サーバーで検証

**この操作は大学の現在の公開サイトを更新します。** 別のプレビューURLには公開しません。
新規GCP DBへ接続するため、以前のRailwayのイベントはこの間表示されません。

新規ワークフローはデフォルトブランチに入るまでActions画面の手動実行に表示されないことがあります。
そのため、初回のブランチ検証は明示的に有効化したブランチpushで起動できます。

1. Repository Variablesに `GCP_ENABLED=true` を設定します。大学向け旧pushワークフローとGCPワークフローの二重公開を防ぎます。
2. Repository Variablesに `GCP_BRANCH_DEPLOY_ENABLED=true` を設定します。
3. `feature/gcp-cloud-run` をpushします。テスト成功後、API更新 → 大学公開が順番に実行されます。
4. 公開前に大学の静的ファイル一式をSFTPで取得し、`university-backup` Artifactとして30日保存します。隠しファイルも含みます。
5. Artifactが保存されたことを確認します。復元のため、この実行のrun IDを記録します。
6. 検証が済んだら `GCP_BRANCH_DEPLOY_ENABLED` を `false` に戻し、ブランチのpushによる再公開を止めます。

全ファイルを上書きする途中に、ページとアセットの一時的な不整合が起こり得ます。
転送失敗時はスクリプトがその場で復元を試みます。ネットワーク断などで復元も失敗した場合は手動復元が必要です。
バックアップと復元はファイルの内容を対象にし、mtimeやサーバー固有の所有権・ACLの復元は行いません。
サーバーのSFTPアカウントに公開先の読取・書込権限が必要です。シンボリックリンクなど未対応のファイルがある場合は公開前に停止します。

### 確認する操作

- 大学トップ・従来カレンダー・Vueカレンダー・検索・ICSが使える。
- 投稿 → 確認メール → 大学の編集ページ → 公開ができる。
- 画像の追加・上書き・表示、イベントの編集・削除ができる。
- ブラウザの通信先がCloud Runで、Railwayや大学の存在しない `/api/` へ向いていない。
- API再デプロイ後もイベント・画像が残る。
- SMTPエラー、DB障害、画像取得エラーが適切に失敗し、秘密情報がログへ出ない。
- 通常ローカル開発が引き続き動く。

### 成功後にmainへ統合

PRのCI結果を確認して `main` へマージします。
`GCP_ENABLED=true` の状態では、mainへのpushからGCP更新 → 大学サイト更新が順番に動きます。
Repository Variable `DEPLOY_API_BASE_URL` に `https://…run.app/api/` を登録し、大学だけを手動再公開する場合の既定値も合わせます。
Workload Identity Providerの条件から作業ブランチを外し、GitHub Environmentの許可ブランチもmainだけへ絞ります。

### 失敗時に大学サイトを復元

まず `GCP_BRANCH_DEPLOY_ENABLED=false` にして、新しいブランチ公開を止めます。
`Deploy to Artwork server` の手動実行で `restore_run_id` に検証公開のrun IDを指定します。
フロントの退避ファイルを復元し、その公開で追加されたファイルだけを削除します。APIのDB・画像は削除しません。
新規ワークフローがmainにない場合は、以下で同じ復元処理をCloud Shell等から実行できます。

1. GitHubの対象runから `university-backup` Artifactをダウンロードし、`bin/university-backup/` に展開します。直下に `site/` と `planned-files.json` があることを確認します。
2. `pip install paramiko==3.5.1` を実行します。
3. 検証済みhost keyをローカルのknown_hostsファイルへ保存します。
4. パスワードを対話入力して復元します。

```bash
export SFTP_KNOWN_HOSTS='/absolute/path/to/known_hosts'
read -r -s -p 'SFTP password: ' SFTP_PASSWORD
export SFTP_PASSWORD
python deploy/gcp/sftp_site.py restore
unset SFTP_PASSWORD
```

復元後は大学のページ・API接続先を確認します。失敗した更新のバックアップを次回の成功版バックアップと混同しないでください。
Artifactには公開ディレクトリの全内容が入ります。そこに非公開ファイルを置かない運用が前提です。

## 6. APIの復元・ログ・データ復旧

APIだけに問題がある場合はCloud Run Consoleの「リビジョン」で、直前の正常なリビジョンへトラフィック100%を戻します。
CLIでも実行できます。

```bash
gcloud run revisions list --service bicycleparty-api --region "$GCP_REGION" --project "$GCP_PROJECT_ID"
gcloud run services update-traffic bicycleparty-api --region "$GCP_REGION" \
  --project "$GCP_PROJECT_ID" --to-revisions 'KNOWN_GOOD_REVISION=100'
gcloud run services logs read bicycleparty-api --region "$GCP_REGION" --project "$GCP_PROJECT_ID" --limit 100
```

GCP→Railwayへ戻す場合は大学サイトのバックアップ復元も必要です。
GCP検証期間の投稿はGCPに残り、Railway経由では表示されません。実投稿がある場合は記録して、投稿者への対応と後日の移行対象を確認します。
DBスキーマの破壊的変更はこのデプロイでは行わないため、APIリビジョンを戻してもDBを巻き戻す必要はありません。

DB復旧はCloud SQLのバックアップ/PITRから**別インスタンス**へ復元し、内容を確認してから接続先を変更します。
画像復旧はStorageのオブジェクトの過去世代を確認し、必要な世代をライブオブジェクトへコピーします。
GCPでの実機検証時に、テストイベント・画像についてバックアップ復元できることも確認してください。
Cloud MonitoringでCloud Runの5xx・レイテンシ・SQL接続数を確認し、Cloud Run URLの `/healthz` に稼働監視を設定します。
Cloud Runを0台まで縮退させるため、初回アクセスには起動時間が加わります。

## 7. ローカルとCIの検証

```bash
npm ci
npm test
npm run build
DEPLOY_API_BASE_URL='https://YOUR_API.run.app/api/' npm run build:geijutsu
docker build -f deploy/gcp/Dockerfile -t bicycleparty-api:test .
```

`npm test` はSQLiteを使用します。専用MySQLテストは破棄可能な `integration` DBだけを対象にします。
CIはMySQL 8.4サービスを起動して次のコマンドを実行します。本番DBには実行しないでください。

```bash
MYSQL_HOST=127.0.0.1 MYSQL_USER=root MYSQL_PASSWORD=TEST_PASSWORD \
  MYSQL_DATABASE=integration npm -w app run test:mysql
```

## 8. 費用・停止・撤去

Cloud SQLは継続稼働費、Storage・バックアップ・Artifact Registryは保存量、Cloud Run・Cloud Buildは使用量に応じて課金されます。
共有CPUはCloud SQLのSLA対象外です。料金は[Cloud SQL料金表](https://cloud.google.com/sql/pricing)と[GCP料金計算ツール](https://cloud.google.com/products/calculator)で確認します。
Cloud Buildのソース・古いDockerイメージにも保存費用がかかるため、利用開始後に保持期間を設定します。

一時停止はGitHubの公開フラグを無効にし、大学サイトを必要に応じて復元してから、Cloud SQLを停止します。
停止しても保存領域・バックアップ等の費用は残ります。
撤去時は必要データをエクスポートし、Cloud Runサービス/Job、SQL（削除保護解除が必要）、バケットの全世代、Artifact Registry、Secrets、Workload Identity連携を削除します。
課金を完全に止めるには残存リソースも確認してください。削除コマンドは自動公開スクリプトに含めません。

## 参考資料

- [Cloud Runのコンテナ要件](https://docs.cloud.google.com/run/docs/container-contract)
- [Cloud RunからCloud SQLへの接続](https://docs.cloud.google.com/sql/docs/mysql/connect-run)
- [Cloud SQLの対応機能・InnoDB](https://docs.cloud.google.com/sql/docs/mysql/features)
- [Cloud RunのSecret Manager連携](https://docs.cloud.google.com/run/docs/configuring/services/secrets)
- [GitHubとWorkload Identity Federation](https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines)
