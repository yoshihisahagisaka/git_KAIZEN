# FACTACT ポータル利用者・利用資格管理 Canonical 追補（2026-12-30）

## 1. 決定・適用範囲
Product Owner の管理画面受入時の指摘と承認に基づく設計。PR #209 の承認済み資格モデル・契約別利用対象・外部メール認証を維持し、管理者が「人が何をできるか」と「サービス・契約に対して誰が何をできるか」を同一の権限データから確認・管理できるようにする。
実装基準 HEAD: `0a8b9331cb286dbcb2313d0ca72073d2173414e8` / Tree: `4aa87ea4e13032ba7ab21aedd359c9eda15cd1ad`。本追補は既存設計の認可境界を緩和しない。既存非公開配備の受入と区別するため、独立した follow-up Draft で実施する。
共通開発標準の main 上の AGENTS.md / DEVELOPMENT_STANDARD.md / KNOWLEDGE_INDEX.md と本リポジトリの AGENTS.md、関連 Canonical・Runbook・証跡を先に照合する。既存 Secure Guard / Secure Send の認証・限定受入、FACTACT の Portal Golden・管理画面・CI を流用し、別認証系・別UI基盤・新規検証基盤を追加しない。

## 2. 用語・構造（確定）
- サービス：提供する業務。提供者（受付・返信等を行う側）と契約先（契約を締結する組織）を区別する。
- サービス利用対象：契約に基づきサービスを利用する企業または個人。契約先と同一の場合も別の場合もある。企業の例と個人の例を同じモデルで扱う。
- ポータル利用者：メール認証を持つ人。ログイン可能性と業務上の利用資格は別物。氏名・メールは識別情報であって権限付与根拠ではない。
- 利用資格：特定の人が、特定サービス・契約に対し、どの立場で何をできるか。契約先側は既存の契約参加者、利用対象側は既存の契約別利用対象紐付けに結び付いた資格。契約先側と利用対象側は排他的でなく、複数対象・契約を持ち得る。対象が企業であっても、その企業の認証済み担当者である人に操作権限を付与する。
- SONIX 型（atLIB → SONIX → SONIX の顧客企業）と一般ヘルプデスク型（atLIB → 契約企業 → 社員）、契約先と対象が同一のケースに共通。組織名が同じでも立場を省略しない。
- 既存の個人連絡先、企業・個人の業務アカウントはそのまま維持。メール認証を業務アカウントと同一視しない。

## 3. 画面仕様
### 3.1 共通
現在の「外部利用者の招待・管理」を「ポータル利用者・利用資格管理」に改める。既存管理メニュー・スタイル・招待API・資格APIを流用し、全利用者の無条件羅列をしない。上部に次の二つの切替を置く。検索・状態・立場のフィルター、表示件数（既存上限内）・ページ移動・空結果を明示。条件変更時にページを先頭に戻し、古い非同期結果を破棄する。初期表示は未選択とし、暗黙に先頭企業を選ばない。
### 3.2 利用者別
氏名・メール検索 → 利用者を明示選択 → 認証状態を含む人の情報 → その人が持つ資格の一覧。
列：サービス、契約先、契約版、立場、利用対象（契約先側は「対象指定なし」）、閲覧、作成、返信、資格状態、期限、操作。
同じ人に複数の契約・立場・対象があればそれぞれ別行。個人の氏名が同じでもメール・内部IDで別人を区別する。権限がない場合と未読込を区別する。
### 3.3 サービス・契約別
サービス → 契約先・契約版を明示選択 → その契約の利用資格一覧。
列：利用者名、メール、立場、利用対象、閲覧、作成、返信、資格状態、期限、操作。対象・立場・状態・氏名／メールで絞り込む。利用者を選ぶと同じ利用者別画面に遷移する。選択されたサービス／契約先／契約版は上部に固定表示し、利用対象と混同しない。
### 3.4 操作・状態
利用資格行と人の認証管理を分離する。既存の利用対象側資格付与・停止を、対象行の明示的なサービス・契約・利用対象・人の文脈で利用する。停止確認には対象となる資格だけを表示する。認証全体の停止・再招待・メール変更は「利用者のログイン管理」として別の領域、既存影響確認を利用し全資格に関わることを表示。登録済みメール認証を再利用し、既存利用者の重複招待を行わない。
契約先側の権限は実際の既存参加者設定から表示する。既存管理経路で対応可能な変更はその経路へ遷移する。契約先限定の停止命令が既存実装にない場合は今回新設せず、認証停止で代用しない。既存の資格操作の意味を拡張しない。利用対象側の変更は既存付与・停止命令の範囲内とし無断の自動失効・再発行をしない。
認証状態と資格状態を別表示。日本語表示（有効、招待中、期限切れ、停止済み、無効等）。閲覧可能な現行契約内で割り当てフラグと実効権限が異なるとき（認証停止、資格期限切れ、紐付け取消など）は実効不可を明示する。終了・失効契約自体は本一覧の対象外（第4.3節）。期限なしと未記録を区別する。監査履歴は既存証跡から参照し、存在しない履歴や期限を作らない。

## 4. 実装契約
起点は `apps/web/src/client/portal-admin-ui.tsx`、既存 PortalQualificationUI、管理API、Portal管理 DB RPC、`service-request-store.ts`、`supabase/migrations/20261227000300_portal_recipient_qualifications.sql`。
現行 `portal_admin_list_scoped` は契約先参加者が存在すれば CONTRACT_PARTNER を返し、利用対象側を代表1件に絞るため、本画面の全資格一覧の正本として使用できない。既存の /api/admin/portal-identities、lookup、impact、/api/admin/portal-recipient-qualifications は旧利用経路を壊さず保持する。

### 4.1 読み取り投影
新設候補 GET /api/admin/portal-qualification-views（命名は本リポジトリの既存規約に合わせる）。
入力：mode=person|contract。person は identityId 必須、contract は serviceId と contractProfileId 必須。その他は role、recipientId（contract の該当スコープ内のみ）、status、query、cursor、limit。default 25、max 50（既存の上限がより小さければそれに従う）。氏名・メールの利用者選択検索は tenant 内認可済み範囲の別の限定 read RPC（非空の検索条件、同じページ上限）を用いる。任意のID指定だけでは認可しない。
返却する1行の論理型：
```ts
type QualificationRow = {
  identityId: string;
  displayName: string;
  email: string;
  identityState: string;
  serviceId: string;
  serviceName: string;
  contractProfileId: string;
  contractPartnerName: string;
  contractVersion: string;
  role: "CONTRACT_PARTNER" | "RECIPIENT";
  recipientId: string | null;
  recipientName: string | null;
  bindingId: string | null;
  qualificationId: string | null;
  assigned: { read: boolean; create: boolean; respond: boolean };
  effective: { read: boolean; create: boolean; respond: boolean };
  qualificationState: string;
  effectiveUntil: string | null;
};
```
型名は仮。DB/APIの実際の命名・既存型を流用して厳密に対応付ける。内部IDは操作・カーソル用で画面には原則表示しない。
論理投影は契約先参加者（factact.service_request_participants、party_role='PARTNER'、実際の can_read/can_create/can_respond、enabled）と利用対象側資格（factact_private.portal_recipient_qualifications、binding）を UNION ALL する。既存 Portal identity と正当な関係で結合する。契約先・対象のどちらか優先の CASE や LATERAL LIMIT 1、権限の OR 集約は禁止。対象名・契約先名は参照可能な正本から取得する。
有効性は portal_recipient_qualification_effective、portal_identity_eligible と既存サービス依頼認可の条件（契約・サービス・参加者・channel・対象紐付け等）を再利用し、割り当て権限と業務経路で実際に使用可能な権限を分離する。認証や有効性の新しい判定体系を作らない。現行の認可対象契約内の資格履歴・失効済みを表示し、既存情報で証明できない権限は fail-closed。終了契約自体の履歴は本一覧に含めない（第4.3節）。旧契約であることだけを理由に再付与しない。
ページングは資格単位で安定順序（例：identity_id, service_id, contract_profile_id, role, qualification_id/契約参加者の安定キー）を使う。NULL の契約先行を含め完全順序を確保し、サーバーでカーソル形式・条件を検証。ページ間に重複・欠落を生じさせない。二つのモードは同じ投影を条件違いで読む。

### 4.2 認可と SQL
既存管理RPCで使う factact_private.require_scoped_grant_approver(session,tenant)、SECURITY DEFINER・固定 search_path=pg_catalog、tenant context の復元（例外含む）および既存 executor/Runtime の最小ACLパターンをそのまま使用。サーバーでセッションから tenant を確定し、指定された契約・利用者・対象が閲覧可能な範囲にあることをDBでも強制。招待中・停止済み等を表示する場合も認可対象集合を拡張しない。Portal Runtime、PUBLIC、その他無権限 role の管理RPC実行・直接アクセス拒否を維持。既存RLS/認可/操作関数・既存81 Migrationは変更しない。
既存APIで不足する読み取り投影だけを追記Migration（82番目、未使用timestampを照合）に追加する。新テーブル・新Role・資格データの移行・既存権限変更なし。追加RPCの所有者・ACLを既存 manifest / Runner 検証 / Postflight 期待値に反映し、既存 ACL を保持。FORCE RLS 62/62 を維持。実機環境には適用しない。
実装前に実際の列型・関数引数・所有権・既存 cursor 規約を固定HEADと照合し、上記の論理型を現行スキーマに対応させること。既存の認可を利用できない場合は新しい権限モデルを勝手に導入せず、統括に具体的な根拠を示す。

### 4.3 契約終了時の閲覧境界（2026-12-30 設計統括による明確化）
今回の管理画面は現行の契約一覧と同じ認可対象集合を採用する。終了・失効・無効サービス・無効チャネル等により `factact_private.portal_admin_contexts(p_session,p_tenant)` が返さないサービス／契約版は、両ビューおよび利用者選択検索の対象外。過去データ・監査記録は消去せず、既存の履歴参照や認証停止・変更時の `portal_admin_identity_impact` の動作は維持する。終了契約の一覧管理権限拡張は未承認・今回対象外。

DBで現行の require_scoped_grant_approver を適用し、同じセッションとtenantで portal_admin_contexts の結果を認可対象集合とする。既存 portal_admin_list_scoped の context existence check（SQLSTATE 42501）を流用。契約別は指定 (service_id, contract_profile_id) が集合に存在することをDBで強制。利用者別および氏名／メール検索では、両立場の元となる参加・資格の各行をこの集合に (service_id, contract_profile_id) で内部結合し、対象外の行が検索、状態フィルター、ページング、件数、氏名・メールの返却に影響しないようにする。検索候補は集合内に少なくとも1件の資格行を持つ人に限定し、任意ID指定での迂回を拒否する。正当なスコープ内の資格の期限切れ・取消・認証停止・紐付け取消は、割り当てと実効不可を区別して表示する。終了契約のみの利用者情報や行を新APIから出さない。既存招待・lookup・impact は変更せず、本一覧の認可根拠には impact を使用しない。

両画面の一覧は「現在管理可能な契約の利用資格」であり、契約の全履歴ではない。画面にその旨を簡潔に示す。契約切替後の自動権限移行や再付与は行わない。本節を第3〜5節に優先して適用する。

## 5. 差分検証と完了判定
既存 `tests/golden/portal-email-identity.test.ts` および既存 Portal Browser test を拡張する。既存の隔離非SUPERUSER PG17 fixture / CI を使用。実顧客・実メール・本番DBに触れない。
- 同一利用者の契約先側＋複数利用対象側、契約先のみ、利用対象のみ、複数サービス・契約を漏れなく別行表示し、両ビューの同一条件で資格行集合が一致。
- 契約先の実際の部分権限と無効参加、利用対象側の部分権限・期限切れ・取消、認証停止、紐付け取消の表示が既存業務アクセス判定と一致。契約切替・終了時は第4.3節に従い現行の管理範囲外となった契約を除外。アクセス不可時に割り当てがあっても実効権限を誤表示しない。
- 非管理者、別tenant、別契約・利用対象の不正組合せ、Portal Runtime、直接SQL・RPCの不正アクセスを拒否。権限外の氏名・メール・件数を漏らさない。追加の既存Golden差分として、同一人物の現行契約と終了契約、終了契約だけを持つ人物、無効サービス・チャネル、契約切替を対象に、両ビュー・検索・直接ID指定・ページングで第4.3節の境界を強制し、現行契約内で失効済み資格を表示できることを確認。既存impactの動作は維持。
- 空検索／不正カーソル／ページ上限、複数ページの完全性、検索・絞り込み・ページ・モード変更で古い結果が混ざらない。GET による変更・メール送信・再招待なし。
- 利用対象だけの資格停止と認証全体停止が別操作として表示され、既存付与・停止・招待・履歴・OTP・依頼・通知・Push認可の回帰なし。
- 既存81 Migrationの不変性、追加Migrationの固定manifestとACL一致、FORCE RLS 62/62、従来のPortal Golden を含む差分 Golden。既存ブラウザでPC＋スマホ幅の操作、用語、行の視認性、未選択状態を確認。
- 既存の5ゲート（Typecheck, Unit, Golden, Build, Browser）および git diff --check。必要な通常CIは一度の差分Commit/Pushに集約する。失敗時は根拠に基づく最小修正と影響範囲の再検証のみ。Gate緩和・スキップ禁止。Image再Build、Trivy再Scan、外部環境への反映は今回の対象外。
- PASS後に Commit・Push・remote HEAD/Tree・差分ファイル・Push CI/PR CI の独立照合、Draft PR に最終証跡登録。部分PASSで停止せず承認範囲内を継続する。Owner固有の判断・操作、安全境界逸脱時のみ報告（理由と具体的手順）。既存PR #209の固定HEADと配備済みDigestは変更しない。

## 6. 未承認境界
Merge、Cloud Run配備・Traffic切替、Hosted Migration、IAM・Secret・DNS・公開境界変更、実メール/Push配送、新Digestへの条件付きリスク受容を行わない。既存固定Digestの非公開限定例外を新候補へ転用しない。SECURITY_NO_GO／一般公開・正式サービスイン NO-GOを維持する。UI差分の配備判断はソース・CI受入後の別承認とする。


## 7. 契約サービス起点の管理画面・一括登録（2026-12-31 Owner承認追補）
本節は2026-12-31のOwner追加承認（契約書フォルダリンク・内部/外部担当者の一括登録・企業/個人リスト取込・画面用語の整理）を固定する。既存#209の契約・認可・Registry・独立確認の意味を変更しない。第3節の画面構成および第4節の読み取り専用追加に関する範囲記述には本節が優先する。新たな書込みは本節の明示範囲だけとし、従来の未承認境界は維持する。

### 7.1 画面・登録順
既存 `OperationalSetupUI` と `PortalAdminUI` を内部管理画面で並べて独立したプルダウンを持たせるのでなく、`apps/web/src/client/main.tsx` の既存認可条件を保持したうえで親が選択状態を共有する。業務画面の対応サービスとは区別した管理対象コンテキストとする。
- 表示する用語は「契約先企業」「契約サービス」「内部担当者」「外部担当者」「契約サービス利用者」。上部は契約先企業→契約サービス（同一企業の複数サービス対応）→必要時のみ契約版。未選択から始め、契約版が一意でないときは明示選択。契約先を切り替えたらサービス・契約版、候補、検索、ページ、未確定の入力をクリア（未保存確認は既存式）。生UUID入力不要。
- 契約情報：契約先、サービス名、契約書フォルダURL、状態、既存契約版・有効期間（確認用）。内部の COMPANY_PC・自己レビュー等の承認済み設定を通常入力項目に出さない。現在のヘルプデスク初期登録は `setup_create_service` の承認済み固定構成をそのまま使い、他サービス型に流用しない。汎用契約JSON入力・契約書本文/金額/SLA/ファイル管理・契約版新規作成/更新/終了の新命令は禁止。現行の状態管理経路がある場合のみ操作に接続し、表示は実データから取得。
- 内部担当者：選択サービス/契約の実際の scoped grants と提供側参加者、状態・期限・業務別操作一覧。既存社内招待、対象範囲・業務権限発行、受付/返信設定、取消を同じ選択コンテキストで利用。全体管理者等の既存全体権限を契約限定権限に偽装しない。IAP、Google、業務権限、提供側参加権限の既存分離を維持。
- 外部担当者：契約先側（PARTNER）の人・権限行のみ基本一覧。第3・4節の人別/サービス契約別ポータル資格ビューを共有。招待、既存認証利用、個別権限設定、認証全体停止を区別。
- 契約サービス利用者：企業/個人（電話受付のみ含む）を一覧にする。既存 `service_recipients` および `contract_service_recipients` の登録・契約別確定・取消の機能をここに統合し、独立した「サービス利用対象」ページ/メニューを置かない。企業行→担当者・連絡先・業務アカウント・ポータル利用資格、個人行→本人・連絡先・業務アカウント・ポータル利用資格。契約所属未設定は「契約への登録待ち」、確認待ちはその状態を表示。企業/個人登録だけで招待・資格発行しない。外部担当者と利用者側を兼ねる一人の認証を再利用するが、立場別の資格行は分離。
- 登録・設定後は同じ serviceId/contractProfileId の最新結果を再取得。各カード/折り畳みから既存申請/確認/付与に遷移し、再度契約を選ばせない。未設定時は理由と既存の次操作だけを表示。受付チャネルの準備前でも契約/内部登録/Registry整理を可能とし、Portal認可は第4.3節の有効 context 内のみ。

### 7.2 契約書フォルダリンク（サービス単位の任意メタデータ）
確認した `20260909000100_platform_baseline.sql` の services は tenant・契約先・name・status を保持し、contract_profiles は version/configuration_json/有効期間を保持する。既存 setup_create_service は COMPANY_PC NOT_APPLICABLE と自己レビュー不可の固定構成で初期版を作成する。契約書リンクは権限を決定する属性ではなく、契約版のJSONや有効期間に書き込まない。
- Git固定基準で既存の同じ意味のリンク項目がなければ `factact.services.contract_folder_url text null` 一列のみ追加（履歴の既存81 Migration変更なし、新テーブルなし、RLS62維持）。サービス単位で保存し、契約版変更で自動書換えしない。既存行はNULL、URLの推定/backfillなし。
- GET/POST は既存 operational-setup router / PgOperationalSetup を流用し、管理対象サービスに限定した `GET /api/admin/operational-setup/contract-folder?serviceId=...` と `POST /api/admin/operational-setup/contract-folder`（論理名、既存ルート規約に合わせる）。POST DTO `{serviceId:uuid,url:string|null,reason:string}`。NULL=明示的なリンク取消。同値書込みはno-op。絶対HTTPS・ホスト必須・最大2048文字・ユーザー名/パスワード/制御文字/空白/バックスラッシュ不可・javascript/data/file等拒否。入力の正規化は前後trimのみ、無断でリンク変更しない。query/fragmentは通常の共有リンクとして保持してもよいが、Secret/署名付き一時資格URLは禁止。入力URLをサーバが解決/取得/検査しない。Drive API・OAuth・DNS等の追加なし。
- 固定ロジック例（サーバZod refine/クライアント予備チェック共通）：`const s = raw.trim(); if (s.length < 1 || s.length > 2048 || /[\\p{Cc}\\s\\\\]/u.test(s) || !s.startsWith('https://')) return false; try { const u = new URL(s); return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password; } catch { return false; }`。DBの限定RPCでも長さ/HTTPS/authority/制御文字を強制し任意文字列/別tenantを拒否。UIは外部リンクとして安全な rel=noopener noreferrer、URLをHTMLとして解釈しない。
- 認可/DB: 既存 `factact_setup_executor` の column-limited grant パターン、既存 services tenant policy、require_scoped_grant_approver、固定search_path、tenant context復元、行ロックを流用。folder列だけ select/update を追加、他列updateなし。get/set限定RPCのみ Runtime EXECUTE、Portal Runtime/PUBLIC禁止。audit_eventsに SERVICE_CONTRACT_FOLDER_CHANGED と serviceId・actor・時刻・reason・設定/取消を記録、URL自体を通常ログ/監査コメントに出さない。Runtimeへの直接更新権限を追加しない。Portal/業務用DTOにURLを含めない。既存 SELECT * 利用箇所/API投影を確認し管理外露出を防止。
- 作成直後の任意リンクは従来の service_create 成功の readback 後に独立の link 設定で保存する。サービス作成成功・リンク設定失敗を区別し、再作成せずリンクだけ修正できる。契約存在や権限発行の条件にはしない。

### 7.3 内外担当者：一括入力と既存操作の組み合わせ
対象 `operational-setup-ui.tsx`, `portal-admin-ui.tsx`, `portal-qualification-ui.tsx`、既存 `staffInvite`, `providerSetup`, scoped-grant、Portal invite/lookup/impact/issue API。新しい招待システム・メール送信機構・Bulk Jobを作らない。
- 既存担当者の複数検索選択に加え、メールアドレスのカンマ/改行/タブ区切り貼付を1回で受付、最大50名/操作。名前付きリストは Excel の「氏名」「メールアドレス」2列TSV（ヘッダーあり/なしはUIで明示）を対応。単純メールリストは `raw.split(/[,\\r\\n\\t]+/u).map(x=>x.trim()).filter(Boolean)` で分割し既存 staffInvite / portalEmail のバリデーションへ渡す。比較キーは既存 lower-case email。重複・無効値を行単位で指摘。メールのみで既存名が取れない新規者は氏名欄を入力して確認（氏名を推測しない）。内は @atlib.jp の既存認証条件、外は portalEmail の既存条件を維持。
- 共通の権限/対象/期限はプレビューで選択し、個別に上書き可能。既に割当済みの行を上書きしない。操作前に既存/招待中/新規/停止/不明と予定操作(追加/既設定/保留/エラー)を可視化。内は SetupOverview.actors/invitations を照合し、外は既存 lookup および第4節資格投影の正本を照合。内外の登録済みメールの別tenantの存在情報は漏らさない。登録済み活性者は再招待なし。同じ人の資格追加/停止で認証全体停止を代用しない。
- 内部新規は既存 `POST /api/admin/operational-setup/invite` {id,email,name,reason}。IAPは既存Owner手順、Google claim前のActor未確定時は「本人確認待ち・権限未設定」、自動でIAP付与/仮Actor発行しない。登録済み有効Actorのみ既存 scoped grant / provider の各コマンドを使用。権限の一括入力は既存と同じ scope/operations/期限を各Actorに明示設定、独立確認/自己承認禁止を維持。既存招待が pending のとき再招待しない。
- 外部契約先側は PARTNER の契約参加者権限を指定。現行 `portal_admin_invite` は新規時read/create/respond全部trueで、既存参加状態を変更しないことを確認済み。読み取り表示だけではOwner要件の個別権限設定を満たさないため、次の必要最小限の追加を承認する。既存APIの互換と実効認可を維持。既存Admin authority（require_scoped_grant_approver）以外への付与は禁止。
  1. 新規外部担当者招待で既存PARTNER権限を明示選択する管理専用追加RPC。既存招待と同じ identity/operator 作成・重複/適格性確認・context lockを利用する。新規招待の対象に限り旧 `portal_admin_invite` の後に指定flagsを同じDBトランザクションで更新（または既存同一条件の限定拡張）。外部に全権限状態を途中公開しない、SMTPはcommit後既存mailerで一回。新規有効PARTNERは read=trueを必須として create/respondを選択（既存inviteのread必須を維持）。現行新規以外の招待/replaceは変更しない。
  2. 既存有効外部Identityの同一tenantでの契約先側参加者設定/個別停止は専用RPC（論理DTO `{requestId,serviceId,contractProfileId,identityId,canRead,canCreate,canRespond,enabled,reason}`）。従来の管理者・portal_admin_contexts・portal_identity_eligible・operatorの portal-only/SCOPED・内部role不存在をDB再確認し、actor authority lock→context lock（既存順）→対象行ロック。PARTNER行のみINSERT/UPDATE。enabled時 read必須、respondはread必須。停止時enabled=false、既存assigned flags/履歴は保持し、実効不可。既存PROVIDER/別契約/利用対象側資格/認証全体は変更しない。新規発行/変更/停止は明示選択・影響確認、監査event・requestIdの既存payload照合方式で記録（同一操作再送はno-op、不一致conflict）。既存参加者の設定を黙って上書きしない。既存mail/OTP再送なし。別契約に対する追加は管理者の明示承認のみ。
  3. 新規RPCの owner は既存 portal executor、参加者表の不足する grant は必要な特定列のみ（既存適格性とRLS維持）、Runtime EXECUTEのみ、Portal Runtime/PUBLIC拒否。既存81ファイル不変、既存利用者側資格API/Provider/partnerの業務認可は変えない。
- 実行は既存個別コマンドをUIから直列に実行し、成功/既設定/明確な拒否/結果不明/未実行を行ごとに表示、既存上限・requestId・CSRFを維持。全件原子的と表示しない。入力全件プレビュー後、確認で一回開始。競合/認可エラー/通信結果不明/SMTP UNCONFIRMEDでは該当行を保全し後続停止、readbackで確定後、未実行のみ再開する。既存inviteは新しいsubject生成・SMTPを伴い自動再送禁止。プレビューのみで送信/書込みなし。実在宛先でのCI試験禁止。

### 7.4 契約サービス利用者：企業・個人のインポート
既存 `InitialImportEntry/InitialImportPreviewPanel` (`initial-import-ui.tsx`) を選択契約内の「契約サービス利用者」から呼び出し、企業/個人切替、CSV、Excel貼り付け、個別登録、照合/申請/確認履歴を同じ画面に置く。既存CSV解析 `initial-import-csv.ts`, `customer-import-preview.ts`, `person-import-preview.ts`, `initial-import-plan.ts`, queue、Registry確認を再利用。5,000行/2MiBの既存プレビュー上限・10件/表示ページ・既存payload上限を維持（5,000行を巨大な単発DB書込み扱いしない）。CSVはUTF-8（現行BOM許可）、Excel貼付はTSVを同じ行列検証に変換する。単一登録も現行1行プレビュー経路を使用。ExcelJS等の新依存や別インポートフレームワークなし。
- TSV→既存CSVの変換は既存表のヘッダーを要求し、タブ/CRLF/LF・引用符エスケープに対応。共通変換は `cells.map(s => '"' + s.replaceAll('"','""') + '"').join(',')` と行連結。TSVの不正な列数/引用/制御文字・既存バイト/行上限違反をエラーにし、変換後も既存parse/previewで必ず検証。複数行セルは未対応なら明示拒否（データを黙って分割しない）。
- 企業基本テンプレート「企業名,電話番号」、個人基本「氏名,メールアドレス,電話番号」は既存と互換。拡張テンプレートは企業「企業名,電話番号,担当者名,メールアドレス」および個人「氏名,社員番号,電話番号,メールアドレス」を任意選択。追加列は任意（ただし担当者メールがある場合は担当者名を確認）。共同利用の電話/同名/メールは候補表示のみ、名前/電話で同一と自動確定しない。社員番号は本人の業務アカウントとして既存Account申請に接続できる場合のみ、利用システム/名前空間の明示を求める。社員番号をLogin/UUID/資格根拠にしない。業務Accountに対応付けできない行は追加情報保留を明示し、黙って捨てない。取込の人物所属は選択した契約先または行で明示選択した実在企業に限定、架空企業や契約外所属を生成しない。
- 企業：既存 `/api/scoped/initial-import/services/:serviceId/proposals` の登録候補・sourceLabel・requestId・独立確認を維持。現行はサービス単位の提供先登録まで。確認済み既存/new企業から返された serviceRecipientId を selected contract の `contractRecipientBind` (既存max200/原子的) の明示選択に接続。選択時に対象契約と候補数を示す。CSV取込だけで契約所属やポータル資格を暗黙生成しない。契約所属確定は同一画面の明示一括確定、現行契約版をDBで再確認。
- 個人：現行 person preview はDB登録未実装、`initial-import-plan.ts` のPERSON branchは organizationId必須、`people.organization_id` NOT NULL。契約企業の社員等は実在する所属企業を明示して既存Registryの affiliated-person input/queue/propose/confirm（`packages/application/src/affiliated-person-contract.ts`, `apps/web/src/server/scoped-registry-routes.ts`）を再利用。新規人物は独立した確認者で確定、既存人物は認可済み候補を選択して再利用。「人物のみプレビュー」を実登録経路に接続する。既存経路が企業Recipient必須で契約企業本人側の登録を許可できない場合、既存Registry申請/確認関数の認可に **選択中の契約の正当な契約先企業に所属する本人** だけの明示的な契約スコープ分岐を追加（同tenant, service-contract-org一致, existing valid context, 既存サービス範囲のRegistry create/review権限と独立確認を強制、対象企業への架空Recipient付与や全tenant参照・直接INSERTは禁止）。所属不明・非対応個人は保留として表示、所属NULL化や新しい人物基盤は追加しない。
- Person確定済み/再利用のIDのみ `setup_attach_person_recipient`（既存POST /admin/operational-setup/person-recipient）→返却されたRecipient ID→契約別一括確定へ。個人の電話は確認済み契約所属に対して既存direct-person contact propose/独立確認を使い、企業担当者名/メールは該当企業の既存affiliated-person proposal/確認に接続する。社名単独の登録だけでは担当者のメール認証を作らない。業務Accountも既存申請・独立確認を流用。必要ステップを行ごとに「確認待ち/本人登録済み/契約登録待ち/契約登録済み/追加連絡先確認待ち/保留」に可視化し、一括選択で次工程に移れる。同じ requestId/operation をunknown時に保持し履歴から照合。申請者による自己確認・取込でVerifiedを自動付与することは禁止。
- ポータル招待は取込済みの対象に対して別操作。企業は人を選び、個人は本人を選び、資格対象・操作・期限を明示確認し、既存発行/停止/再利用経路を用いる。取込、連絡先、契約所属承認からSMTP/OTP/Pushを自動で送らない。

### 7.5 実装・検証固定条件
事実参照：#209固定HEADの operational-setup-ui.tsx / main.tsx / portal-admin-ui.tsx / initial-import-ui.tsx（企業登録・個人プレビュー、10件申請）/ operational-setup-routes.ts / persistence/operational-setup.ts / scoped-registry-routes.ts / initial-import-csv.ts / person-import-preview.ts / initial-import-plan.ts / 20260909000100_platform_baseline.sql / 20261221000100_operational_setup.sql / 20261219000100_portal_email_identity.sql / 20261227000100_contract_service_recipients.sql / 20261227000300_portal_recipient_qualifications.sql。既存取込独立確認、契約別binding、Portal Golden、Operational Setup Golden、既存ブラウザを優先。横断：Cashflow app/test/goldenImport.test.ts（入力→正本照合の参照、ExcelJS/財務モデルは流用不要）、Secure Send PR#21実メール・取消、FACTACT #209既存受入。共通開発標準 main 三原本を再確認済み。
- 同じPR #211で第4.3節・第7節をまとめ、既存81 Migration不変。追加SQLは未使用番号の最小セット（旧82番read-only限定は本追補の必要なmetadata/partner/個人登録の追加に限り拡張）。新テーブル・新Roleを前提にしない。既存FORCE RLS 62/62、厳密manifest・ACLの差分確定。個別経路に必要なDDL/RPCの正確な既存型・所有者・grant・lockを確認して追加。既存の直接アクセス拒否を減らさない。変更量を抑えるため、同一目的のMigrationは集約し、既存runner/postflightの固定契約を更新。
- 受入A: 契約先Xのサービス2件と別契約先Y、既存/新規契約、共通選択状態の切替・未選択無表示、内部/外部/契約サービス利用者の3区分、同一人物の複数資格、企業・個人の表示、全操作後の最新状態・PC/390px。旧「サービス利用対象」独立メニューなし。
- 受入B: folder追加/修正/取消/同値再送、別tenant/権限外/不正URL拒否、契約JSONと既存版数/権限不変、非管理API・PortalへURL漏洩なし、外部URLのサーバアクセスなし。
- 受入C: 既存Actor+新規+pending+重複+無効メールの混在、複数名の選択/共通・個別権限/部分成功表示、内部claim前権限なし、外部既存認証再利用でSMTP0、選択したPARTNERのみ変更・停止、付与の別tenant/契約拒否、予期せぬSMTP/通信結果で二重発行・再招待なし。実メールやIAP変更を行わない。
- 受入D: 既存企業/新規企業、既存個人/新規個人のCSV/TSV/1件登録 → 認可済み照合・申請 → 別Actor確認 → 選択契約への明示一括確定 → 電話/アカウントと必要時だけ別資格付与。1,000件相当の合成プレビュー、既存5000/2MiB境界、ページ/10件制限、重複/曖昧候補/無効行/別契約・別tenant/未所属/不明結果を安全表示。Registry正本重複・自動資格/SMTPなし。取込完了後の検索・更新、契約切替で旧自動移行なし。社員番号・追加連絡先の保留表示を確認。
- 既存の第5節の全受入条件も維持し、通常5ゲート（Typecheck, Unit, Golden, Build, Browser）、git diff --check、Commit/Push、remote HEAD/Tree照合、Push CI/PR CI SUCCESS、PR #211最終証跡登録まで一括実施。ソース/隔離受入の完了までであり、Image再Build/Scan、Registry/Hosted Migration/Deploy/Traffic/実メール/Push/一般公開/Merge/new digestリスク受容は禁止。PR #209の固定基準・配備・SECURITY_NO_GOを保持。独立ユーザーの実機操作が必要な場合のみOwnerへ具体手順を報告。部分PASSで終了せず、承認範囲で継続する。


### 7.6 契約書フォルダURLの列ACL（設計統括確定）
固定Commit `32346b744adf8f30399eea2d325ebb62d110a20e` に対する実装担当の非SUPERUSER隔離Golden報告と原本を確認。既存 `20260909000100_platform_baseline.sql` は factact_runtime に factact.services のテーブル単位SELECTを付与する。URL列追加だけでは同一tenantのRuntimeによる直接取得を防げない。これは7.2の既存「管理RPC限定」要件を実現するための必要差分であり、閲覧権限の拡張ではない。別テーブル・新Role・新認可モデルを作らず、以下の列ACL化を承認する。

追加Migrationの同一トランザクションで、旧81適用済みの実際のservices列集合およびgrantor/role membershipを照合したうえで、既存列の権限を保存してからテーブル単位SELECTを取り消す。URL列の公開期間を作らない。固定基準のbaselineにある8列は以下のとおり（追加Migrationの直前にも厳密照合）。実行者は既存Migration owner/ACL確定手順を流用し、SUPERUSER/BYPASSRLSをRuntimeへ付与しない。

```sql
-- 既存8列に対する参照権限を維持。新規列は含めない。
GRANT SELECT (id, tenant_id, organization_id, service_model_code,
              name, status, created_at, updated_at)
ON TABLE factact.services TO factact_runtime;
REVOKE SELECT ON TABLE factact.services FROM factact_runtime;
-- 新規列の参照・更新を許すのは既存の限定管理executor。
GRANT SELECT (contract_folder_url), UPDATE (contract_folder_url)
ON TABLE factact.services TO factact_setup_executor;
```

既存の正当な列権限は取り消さない。PUBLIC/間接メンバーシップ/他の実行roleを含むテーブルSELECT経路がURL列の参照を許していないことを実効ACLで確認し、servicesに対して既存の同等列集合のみを保持する必要最小限の補正を行う。既存の限定executorの他列権限は一切拡張しない。既存内部/Portal Runtimeから管理executorへのSET ROLE, INHERIT, owner/BYPASSRLS等の経路は認めない。URLを返す唯一の業務経路は7.2の管理RPC（既存セッション・tenant・管理者認可・固定search_path）。RuntimeにはこのRPCへの既存方式のEXECUTEだけ、Portal Runtime/PUBLICにはEXECUTEもURL列アクセスも不可。

実装箇所を原本で確認済み：`apps/web/src/server/persistence/join-repository.ts` の service(id) と services()（それぞれ42/113行、固定基準）。下記2箇所のみを同じ既存列の明示projectionに変更し、従来の型・順序・条件を保持する。
```ts
service(id: string) {
  return this.one<Service>('select id, tenant_id, organization_id, service_model_code, name, status, created_at, updated_at from factact.services where id=$1', [id]);
}
services() {
  return this.many<Service>("select id, tenant_id, organization_id, service_model_code, name, status, created_at, updated_at from factact.services where status='ACTIVE' order by name,id");
}
```
他ソース/SQL関数/ビュー/テストにservices由来の全行投影（s.*, row_to_json(s), to_jsonb(s), composite return等）があれば、既存の認可・返却項目を維持する明示列へ最小補正し、URLを含めない。関係ないSELECT *は変更しない。既存81 Migrationは変更禁止。新規関数・既存関数の必要な限定差分だけを追加Migrationに含め、既存ACL manifest/Runner/Postflightの期待値をテーブルSELECTから固定8列SELECTへ厳密更新する。表ACLの検査のみで成功扱いせず、実効列ACLを固定検証する。FORCE RLS 62/62、既存の他table/role/ACLは保持。

既存非SUPERUSER隔離Goldenに必要差分だけ追加：
- factact_runtime下で上記8列のSELECT・従来の service(id)/services()・既存業務経路成功、`has_table_privilege('factact_runtime','factact.services','SELECT')=false`、各旧列の has_column_privilege SELECT=true、contract_folder_url の SELECT/UPDATE=false（PUBLIC/継承を含む）。
- 同一tenantの実データを合成fixtureに設定し、直接SELECT contract_folder_url、SELECT *、全行JSON投影等のURL取得がSQLSTATE 42501。Portal RuntimeもURL参照/更新と管理RPC拒否。既存RLS別tenant拒否を維持。独立した認可済み管理セッション経由のget/set/取消は成功、非管理者・他tenantは拒否。業務API/Portal/通常ログ/監査にURLが含まれない。テスト用URLは合成文字列のみ。
- Migration replay/no-op、固定manifest・ACL一致、既存Goldenおよび通常5ゲート。既存のローカル差分を保持し、今回のACL差分を最終統合へ組み込む。未完了の第7節全体を継続し、全PASS後のみCommit/Push/remote照合/CI/最終証跡。Hosted変更、Merge、配備、再Image Build/Scanは禁止、SECURITY_NO_GO維持。

状態：設計承認・Git記録。コード実装、検証および環境反映の完了を意味しない。
