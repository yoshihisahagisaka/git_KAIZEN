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

状態：設計承認・Git記録。コード実装、検証および環境反映の完了を意味しない。
