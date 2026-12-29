# FACTACT — サービス利用対象・ポータル利用権限・管理画面 Canonical

Status: Product Owner approved design / implementation and acceptance pending
Date: 2026-12-27
Baseline: 223dfe2621e1d3859b927742e17af78b3829d712 (Draft PR #209)
Scope: FACTACT common service model; not SONIX-specific customization.

## 1. 決定と優先順位

本書は2026-12-27のOwner承認を記録する。既存Canonicalの Service / Organization / Contract Profile / Service Recipient / Authority / Contact Point / Registry の意味とFACT FIRST、Change → Verify → Commitを維持する。2026-12-13 Common Service Operating Context Decisionを補足し、利用者の立場と管理UXについて本書を新しい決定とする。実装完了・公開承認を意味しない。

| 画面用語 | 意味 |
|---|---|
| サービス提供元 | 対応を提供する主体（通常atLIB）。契約先及び利用対象とは別の役割 |
| サービス | 提供される内容 |
| 契約先 | サービスの契約相手。契約プロファイルと有効期間を保持 |
| サービス利用対象 | 契約の下で実際にサービスを受ける企業・個人等。Service Recipient |
| 運用担当者 | 提供側で業務を実施するActor。内部業務権限とポータル受付/返信権限は独立 |
| ポータル利用者 | 明示的な利用資格と本人認証を持つ人。契約先側またはサービス利用対象側等の立場は別途決定 |

Tenantは分離境界であり契約先ではない。企業・個人等に固定の「提供企業」「契約企業」属性を貼らず、サービス・契約との関係で立場を決める。内部識別子や既存データを表示名のみの理由で変更しない。既存Service Recipient型を拡張可能なまま維持するが、今回の操作・受入対象はOrganizationとPerson。

## 2. 共通構造と実例

- SONIX ONE: atLIB（提供元）→ SONIX（契約先）→ SONIXの顧客企業（利用対象）。顧客企業ごとの担当者がポータルを利用できる。SONIXの契約先側担当者も別の立場で利用できる。
- 直接ヘルプデスク契約: atLIB（提供元）→ ヘルプデスク契約企業（契約先）→ その企業の社員（Personの利用対象）。契約先の担当者及び社員がそれぞれ利用できる。
- 直接利用など契約先と対象の実体が同じ場合も関係・権限を混同しない。追加対象やポータルを使わないサービスに不要な登録を強制しない。
- 同じ企業・個人の既存Registryを再利用。利用対象の登録とポータル招待は相互に自動付与しない。

## 3. Registry・連絡先とアカウント

Organization/Person → 複数Contact Point（電話等）。企業の代表番号/共用番号、社員の直通/携帯を表現し、有効期間と履歴、既存確認・訂正・失効を保つ。同じ番号を複数候補とすることを許容し、電話はCTI候補のみ、認証・権限には使わない。
Organization/Person → 複数の業務Account（利用システム、アカウント識別子、状態、有効関係）。Person HAS_ACCOUNT Account、Account BELONGS_TO Application等のTyped Relationは既存**設計**であり、固定実装には対応するテーブル・登録コマンドがない（[Preflight](https://github.com/yoshihisahagisaka/git_KAIZEN/pull/209#issuecomment-8109221942)）。既存Organization/Person、Contact Pointの変更確認・履歴、権限、DB境界を流用し、業務AccountとApplicationおよび所有関係のみ3Aの最小additive実装を行う。企業のアカウントも企業との明示的な関係で表現し、担当者を推定しない。パスワードや秘密をこの管理画面に保存しない。
業務Account、Contact Point、Portal Email Identityは別。企業は個別本人認証の複数ポータル利用者を持てる。1人が複数サービス/立場を使う場合は資格を明示し、同一認証主体を重複作成しない。既存の生存email/operator一意性・OTP・端末記憶・失効を維持する。複数ログインメールを同一人に付与する機能は今回の業務アカウント複数化とは別であり、要件なく実装しない。

## 3A. 業務Accountの不足実装に対する追加実装契約（2026-12-27）

### 事実と適用範囲

固定8da6d9f13e0cadeb13fc24b328bef62a5fb9d8eeでのOwner報告・PR #209 #8109221942とDDL照合：20260909000200_join_slice.sqlのrelationsはPERSON → USES_PRIMARY_DEVICE → DEVICE専用。型・FK・一意制約及びjoin-repositoryは端末割当の正本。既存業務Account/Application実装は特定できていない。別レーンの認証Account/Portal Identityを流用するのは意味・権限が異なるため不適切。共通標準の横断索引とFACTACT再利用監査に該当する業務Account CRUDの成功証跡なし（横断コード検索も該当結果なし、全リポジトリ不存在の証明ではない）。既存実績をADAPT：20261126000900_contact_points.sql、20261129000600_contact_point_add_commands.sql、20261129000700_contact_point_add_workspace.sql、20261129001000_contact_point_lifecycle_commands.sql、20261129001100_contact_point_lifecycle_workspace.sql、20261205000100_executor_function_acl_finalization.sql、ContactManagement/ScopedAccessReader、Person/Organization Recipientの既存型。実装方式の不足をここで補完し、Ownerが承認済みの複数業務Account登録/確認/訂正/失効/履歴だけを実現する。既存端末relationsには一切変更を加えない。新規認証、IDaaS、パスワード保管、外部Account作成/削除/同期、汎用Relationエンジン、別管理基盤は対象外。

### Storage（後続additive migration、固定manifest/ACL ledgerに追記）

概念名と物理名を固定。各テーブルは id uuid PK、tenant_id uuid NOT NULL、unique(tenant_id,id)、tenant FK、FORCE RLS、既存tenant境界と同一の最小ACL。既存署名・配備済みSQL/manifestの既存項目/端末関係を変更しない。

| 物理テーブル | 必須項目・制約 |
|---|---|
| factact.applications | name text（1–200）、namespace_key text（1–200、大小文字を保持）、created_at、source_change_id；unique(tenant_id,namespace_key)；実際のアカウント名前空間を明示指定、単なる表示名による自動統合禁止。異なる顧客・環境で同一名称の場合も区別可能 |
| factact.business_accounts | application_id uuid NOT NULL、account_identifier text（1–320、大小文字・識別子保持）、created_at、source_change_id；unique(tenant_id,application_id,account_identifier)、複合FK(tenant_id,application_id)→applications。識別子はtrimした入力、制御文字禁止、メール形式・小文字化の強制なし。秘密情報保存欄なし |
| factact.business_account_assignments | account_id uuid NOT NULL、organization_id uuid NULL、person_id uuid NULL（排他的OR）、status ACTIVE/ENDED、effective_from/effective_to timestamptz、started_by_change_id、ended_by_change_id、verified_at、created_at；複合FK(tenant_id,account_id)→business_accounts、(tenant_id,organization_id)→organizations、(tenant_id,person_id)→people |
| factact.business_account_change_requests | immutable typed source（下記）; service/contract/recipient/actor/ownerの複合FKとtenant分離。提案者がsource、対象の正本を直接更新不可 |

source_change_id、started_by_change_idとended_by_change_idは既存changes(tenant_id,id)複合FK。終了状態はeffective_to及びended_by_change_idと一致し、effective_to >= effective_from。各Accountに対するOrganization・Personの複数明示関係は許容し、同じ所有者と同じAccountのACTIVE関係だけを部分uniqueで禁止（organization_id/person_idそれぞれ別index）。所有関係の登録はその所有者からのaccount表示にのみ使い、他所有者の列挙や権限を生まない。登録済みAccountの新たな関係を作る場合も独立確認必須。存在は未認可の検索/エラーから漏らさない。ApplicationとAccountの識別情報を上書きしない。訂正は新しい識別子への関係追加と旧関係終了を原子的に実行。再登録は新しい関係行、既存終了行の再活性化は禁止。退役はFACTACTの管理上の関係終了であって外部アカウント無効化ではない。未知の外部状態・実在開始日は作らない。effective_from/toは確認確定時刻（knowledge validity）、実際の発生時刻と混同しない。既存データの自動補完/backfillなし。

### Command contract（既存Contact Pointのsource → Change → 独立確認 → Commitを適応）

- request DTO: requestId, serviceId, contractProfileId, serviceRecipientId, owner:{kind:'ORGANIZATION'|'PERSON',id:uuid}, operation:'ADD'|'REPLACE'|'RETIRE', applicationRef:{applicationId:uuid} OR {name,namespaceKey}, accountIdentifier, assignmentId, sourceLabel(1–200), reason(1–1000)。ADDはapplicationRef/accountIdentifier必須・assignmentIdなし、RETIREはACTIVE assignmentId必須・新識別子なし、REPLACEはACTIVE assignmentIdと新applicationRef/accountIdentifier必須。空値・過長・制御文字・未定義fieldはZodとDBで拒否。DTOにpassword/token/secret/認証資格項目なし。ADDの既存Account再利用は同じ明示名前空間・同一識別子かつ確認済み所有関係の登録として扱い、他所有者の情報を応答しない。新規namespace衝突時はgeneric conflict、権限外のID/詳細を返さない。
- sourceに全request context、owner_type/owner_id（実FKはorg/personの排他的列、生成列でowner_id/typeを導出）、旧assignmentId、旧状態・開始時刻・accountIdのsnapshot、新Application識別子/Account識別子、sourceLabel/reason/actor/created_atを固定保存。exactly-one source checkに business_account_change_request_id＋business_account_owner_id を追加し、既存全分岐は両列NULLのときだけ、追加分岐は旧source列全NULL・change_kind='BUSINESS_ACCOUNT_RELATION'・change_type='KNOWLEDGE_STATE_CHANGE'・subject_type=owner_type・Person subject_id=owner_id、Organization subject_id NULL。sourceとの複合FK(tenant,source,owner,proposed_by,subject_type)、unique(tenant,source)、二者チェックをContact Additionと同様に追加。旧Changeを読み書きする経路から新sourceを除外するrestrictive SELECT/INSERT/UPDATE policyを付与（既存PUBLIC/Runtime直接アクセス不可）。既存changesの制約一覧をそのまま維持、移行の際に旧source分岐を削除・緩和しない。
- factact.business_account_propose_session(session_hash, request_uuid, service_uuid, contract_uuid, recipient_uuid, typed jsonb) → change UUID。session由来tenant/actor、現在有効で一意の契約・サービス・recipientの厳密な一致、内部SCOPED非portal-onlyを確認。ownerはORGANIZATION recipientなら該当orgまたはその有効所属Person、PERSON recipientなら該当本人のみ（組織全体の権限にならない）。既存20261106001400のrecipient_type/recipient_id/recipient_organization_idを型に従い使用。権限は既存REGISTRY READ+CREATE（ADD）、READ+UPDATE（REPLACE/RETIRE）、SERVICE/SERVICE_RECIPIENTの対象一致。Contact Addのpolicy activationまたはSTOP時fallback禁止、lock_scoped_actor_authorityと既存policy/contract/recipient/ownerロックを踏襲。旧contact_add_authorizedはOrganization専用なので直接Personに転用せず、同じチェックに型付きPerson分岐を追加する。新しいgrant categoryや権限緩和なし。
- factact.business_account_confirm_session(session_hash,change_uuid,summary) → change UUID。現行有効な内部REGISTRY READ+REVIEW+APPROVE、別actor、proposed sourceの正本を再照合し、旧assignment/owner/namespaceのsnapshotと一致した場合のみ1 transactionでChange verified/committed、関係追加/終了、audit。権限・所属変更・失効・stale snapshot・重複でSTOP、部分更新なし。既存requestId再試行は同一actor・同一payloadのみ同一結果、同ID異payloadはconflict、同reviewerによる確定済み同一Change再実行は状態不変、自己確認は常に禁止。非確認提案は正本に反映しない。sourceとhistoryのUPDATE/DELETE禁止。Application/AccountのINSERT及び関係INSERT/終了列UPDATEのみ付与、退役行の再変更禁止。既存factact_contact_executorのNOLOGIN/NOBYPASSRLS、session-bound SECURITY DEFINER、固定search_path、ACL finalizationの方法を適応。新しいDB Role・基盤を作らない。実行者には関数EXECUTEのみ、Runtimeへの表直読・直書・Role membershipなし。source監査にはIDとoperation、状態、時刻を記録し識別子・秘密・セッションをログに出さない。
- factact.business_account_list_session(session_hash,service_uuid,contract_uuid,recipient_uuid,owner_kind,owner_uuid,limit,cursor) → scope内のAccount/サービス名/名前空間/関係状態/確認日時のみ。factact.business_account_queue_session(...,mode OWN/REVIEW,limit,cursor) → 許可された提案のみ。既存Contact queueの上限・cursor・stale response/入力検証・自己確認禁止を適応。readはREGISTRY READ、reviewはREAD+REVIEW+APPROVE。候補Applicationはこのscope内の既に閲覧できるAccountからのみ提示。テナント全体のアカウント/名前空間リストは作らない。

### UI/統合

既存ContactManagementの「サービス利用対象」→企業または本人→連絡先/業務アカウントの選択を共通化し、Accountは「利用システム名」「アカウント識別子」「登録根拠」「状態/履歴」。新規/訂正/利用終了、確認待ち、確認者による確定を現在のContactManagement/ScopedRegistryReview UIの方法で実現。通常利用者はUUID入力不要、新規namespaceは表示名とは別の明示識別名、既存namespaceは認可済み候補から選択。既存本人/企業情報、電話関連、Portal資格・認証は別のまま。現行Contact Pointの物理テーブルは企業・個人両方対応だが、現行contact_add_lock_contextとdirectory/readはOrganization Recipient専用。直接Person RecipientがOrg未登録でも許可済み本人の連絡先/業務Accountにアクセスできるよう、既存Contact Pointの権限・確認・履歴をPerson分岐に適応する。Org Recipientなら既存経路のみ。新たな電話マスターを作成しない。Portal利用者本人にRegistry編集を自動付与しない。

### 差分検証と実行条件

既存Contact Point Golden、browser、Registry fixture、隔離PG17、manifest/ACL検証を適応。企業AとPerson Pそれぞれに2種類のAccount、同名異namespace、同一scopeの重複拒否、他service/contract/recipient/tenant拒否、同じ企業に所属する別Personからの不正操作拒否、無効な所属/契約/権限・policy activation後拒否、自己確認拒否、未確認非表示、訂正・利用終了・履歴・同一requestId再実行・stale競合・直接SQL書込拒否。既存device relations不変・既存Contact Pointまで再設計しない。標準5ゲートに含め、追加の独立ゲート/環境は作らない。
本追加仕様は既承認の業務Account機能を実行可能にする設計統括の補足であり、新しい事業要件・外部公開承認・実装PASSではない。コードの組込時は固定DDL最終状態/制約/ACLに従って正確なSQLと既存APIへの結線を行い、Scopeを拡張しない。既存の新規実装禁止は再利用可能な機能の重複に適用し、未実装と確認された本最小差分まで禁止する意味ではない。5ゲートは未実行のまま、再開後に一括実装・検証する。

## 4. ポータル立場と境界

| 立場 | 許可する対象 |
|---|---|
| 契約先側担当者 | 明示的に許可されたサービス×契約の依頼。既存PARTNERの契約境界・操作権限を維持 |
| 利用対象側担当者（企業） | 明示資格のある該当Organization Recipientの依頼のみ |
| 利用対象本人（社員等） | 明示資格のある該当Person Recipientの依頼のみ |
| 提供側運用担当者 | 既存PROVIDER参加権限・内部入口の認証と権限の範囲のみ |

認証主体と資格を分離し、資格は tenantId + serviceId + contractProfileId + role（契約先側/利用対象側）+ recipientId（利用対象側は必須）+ actor/identity と有効期間・操作の組。Organization/Person Recipientは既存Service Recipient IDを参照、契約下の正しい対象であることをサーバ/DBで強制。契約先側にrecipientIdを混ぜない。立場・契約が複数ならログイン後に許可されたコンテキストを明示選択（単一のみ既存の自動選択可）。任意IDやUIの選択肢は権限証明にならない。
現在のPARTNERは契約単位であり、利用対象側の資格を同じPARTNERに割り当てるのは禁止。Service Requestに利用対象を明示関連付け、一覧・詳細・作成・返信・状態・通知/未読・リンク遷移・将来のPush配送・購読取消を同じ実効資格に照らして判定する。対象不明の既存依頼は既存契約先/提供側の正当な閲覧を維持、利用対象側への自動公開禁止。本人の所属、電話、メール、企業名文字列を根拠に過去依頼を割当しない。契約/対象/資格の失効後、直接URL・既存セッション/端末でも拒否。別契約/別Tenantは禁止。資格停止と本人認証全体の停止を分け、後者は全サービス・端末に影響することを確認表示する。既存メール・認証・内部API拒否、CSRF、RLS、SECURITY DEFINERの制約を維持する。

## 4A. 契約とサービス利用対象の明示的な紐付け・更新（2026-12-27）

### 固定実装の不足と決定

[Preflight #8109550273](https://github.com/yoshihisahagisaka/git_KAIZEN/pull/209#issuecomment-8109550273)の指摘を原本で確認。20260909000100_platform_baseline.sqlのcontract_profilesはservice_id/version/有効期間/状態を保持。20260909000200_join_slice.sqlと20261106001400_organization_service_recipient.sqlのservice_recipientsはservice×Person/Organizationであり契約版IDを保持しない。20261106001600_scoped_actor_grants.sql及びContact Point sourceはそれぞれserviceに合うcontract FKとrecipient FKを持つのみで、その組合せの契約所属の証明にはならない。20261221000100_operational_setup.sqlのsetup_attach_recipient・setup_admin_overviewもservice単位。既存のサービス利用対象、Actor grant、過去依頼、人物所属を新しい契約所属の証明として推定・移行してはならない。

同じcontract_profile_idのままの定期的な請求・通常継続（契約版変更なし）で利用対象/Portal本人を再登録する必要はない。ただし既存版の有効期限切れ後の権限延長は自動で行わない。新しいcontract_profile_id（更新・契約条件変更・再契約・別契約）について既存版と同一の権利と推定しない。契約版が別なら明示設定が必要。企業/個人、Service Recipient ID、電話、業務Account、認証Identityはそのまま再利用し、契約との関係だけを登録する。管理者は既存利用対象一覧から必要な対象を選択・一括確定できる（全件の暗黙継承なし）。既存有効Portal本人に対する新契約の利用資格も管理者が別に明示確認・発行する。利用対象の紐付けだけではPortal資格を作らない。対象の既存有効Identityには新資格の確認・発行のための再招待/メール送信/OTP再登録は不要。未招待・失効Identityは既存招待・再招待フローのみ。旧資格の書換え・復活・セッションへの暗黙追加は禁止。役割・対象・操作の選択が必須。新契約から旧契約の依頼履歴を自動参照しない。

既存成功方式をADAPT：FACTACTのscoped grantの明示発行/取消・有効期間・二つの複合FK、既存setup管理者認可、監査、request context lock、Portal既存Identity（新認証基盤不要）。横断：Secure Send [PR #22 #7647589523](https://github.com/yoshihisahagisaka/atlib-ppap-file-transfer/pull/22#issuecomment-7647589523) 隔離DBで契約・履歴・append-only・境界PASS、[同PR #7658069184](https://github.com/yoshihisahagisaka/atlib-ppap-file-transfer/pull/22#issuecomment-7658069184) の版変更と継続期間の分離は設計指示（商用実接続PASSではない）。異なる契約/課金テーブルのコピーはしない。FACTACTの独立した契約×recipient所属実装は未実装と確認され、必要な1関係テーブルのみ追加する。

### 最小additive schema

配備済みMigration・旧Service Recipient・端末relations・既存契約履歴は変更しない。以下を後続migrationの契約所属部分のDDLとして固定（既存manifest/ACL ledgerへ追記、RLS/関数は後述）。status ACTIVEは発行済みであって今有効という意味ではない。実効判定は時間・契約・サービス・対象・資格により行う。失効済み行を再利用しない。

```sql
create table factact.contract_service_recipients (
 id uuid primary key,
 tenant_id uuid not null,
 service_id uuid not null,
 contract_profile_id uuid not null,
 service_recipient_id uuid not null,
 status text not null default 'ACTIVE' check(status in ('ACTIVE','REVOKED')),
 effective_from timestamptz not null,
 effective_until timestamptz,
 issued_by_operator_id uuid not null,
 issued_at timestamptz not null,
 issued_reason text not null check(length(btrim(issued_reason)) between 1 and 1000),
 revoked_by_operator_id uuid,
 revoked_at timestamptz,
 revocation_reason text,
 unique(tenant_id,id),
 unique(tenant_id,id,service_id,contract_profile_id,service_recipient_id),
 check(effective_until is null or effective_until > effective_from),
 check((status='ACTIVE' and revoked_by_operator_id is null and revoked_at is null and revocation_reason is null)
    or (status='REVOKED' and revoked_by_operator_id is not null and revoked_at is not null
        and revoked_at>=issued_at and revocation_reason is not null
        and length(btrim(revocation_reason)) between 1 and 1000)),
 foreign key(tenant_id,contract_profile_id,service_id)
   references factact.contract_profiles(tenant_id,id,service_id),
 foreign key(tenant_id,service_recipient_id,service_id)
   references factact.service_recipients(tenant_id,id,service_id),
 foreign key(tenant_id,issued_by_operator_id) references factact.operators(tenant_id,id),
 foreign key(tenant_id,revoked_by_operator_id) references factact.operators(tenant_id,id)
);
create unique index contract_service_recipients_one_unrevoked
 on factact.contract_service_recipients(tenant_id,service_id,contract_profile_id,service_recipient_id)
 where status='ACTIVE';
alter table factact.contract_service_recipients enable row level security;
alter table factact.contract_service_recipients force row level security;
revoke all on factact.contract_service_recipients from public,factact_runtime;
```

FKの参照先一意制約は既存20261106001600及び20260909000200に存在。認可利用側から参照する正本はこの関係ID（bindingId）。新しいrecipient側資格にはbindingId、tenant/service/contract/recipientの5列複合FK必須。新たにrecipientを指定する対応依頼にも同じ5列FK。既存依頼/新規契約先側・提供側依頼で対象未指定の場合は両方NULL（bindingIdとrecipientIdのNULL一致CHECK）、recipient側の新規作成では両方必須。旧の依頼を名称、Work、grant、所属等から自動backfillしない。過去行のbinding参照は削除せず履歴として保持（ON DELETE CASCADEなし）。旧bindingを取消後に同じ契約・対象を再登録した場合は新bindingIdと新資格。旧bindingに紐付く依頼・通知の対象側公開は再開しない。契約先/提供側の既存権限はそのまま。対象側の過去履歴再公開や契約間移送は今回対象外とする。

### 確定・失効と既存管理操作

- 既存の内部管理者 `factact_private.require_scoped_grant_approver(session,tenant)` を唯一の発行/取消authorityとして使用。通常の運用担当者、契約先/利用対象Portal Actor、Registry確認者には紐付け付与権限なし。既存`factact_setup_executor` NOLOGIN/NOBYPASSRLS、RLS tenant policy、限定SECURITY DEFINER/fixed search_path、既存ACL finalizationを流用。新Role/新管理基盤なし。本人確認全体の停止、Service Recipient自体の停止、契約版の停止は別。
- `factact_private.setup_bind_contract_recipients(p_session text,p_tenant uuid,p_service uuid,p_contract uuid,p_bindings jsonb,p_reason text)` → jsonb（確定済みbindingId/recipientIdの配列）。strict rows [{bindingId:uuid,recipientId:uuid}] 1–200件、重複ID/recipient、不明field/NULLを拒否。明示の選択のみ・一括全件原子的確定。既存サービス利用対象追加と同じ画面で確定、新規対象の作成は既存`setup_attach_recipient`のtyped拡張またはexisting person registrationと同じトランザクションで必要な関係を追加する。service/contract/recipientの出所が違う場合は拒否、全件成功か全件失敗。新規UUIDは既存requestId作法でクライアント生成、同bindingId同一actor/payloadの再試行は同一結果・変更なし、不一致や失効済みIDはconflict。別IDの同一ACTIVE組合せは既存関係を勝手に上書きせずconflict/最新再取得。既存の管理者承認済み発行パターンと監査を踏襲。
- 契約・サービス・対象・tenantの有効状態と型を実行時にDB確認。契約は同serviceの明示ID、status ACTIVE、終期未到来、対象はACTIVEのService Recipientかつ対応するPerson/Organization自体も有効。新契約版は現行の管理画面に既に存在する場合のみ将来開始分の紐付け準備を許可（契約版作成/更新機能自体は新設しない）。binding.effective_from=greatest(DB現在時刻,contract.effective_from)、effective_until=contract.effective_to。空期間拒否。新資格の発行は既存の有効契約/Portal channel判定を満たすときだけ（将来の招待送信や新channelスケジューラ不要）。実効化はDB時刻で判定、新しいジョブ不要。
- `factact_private.setup_revoke_contract_recipient(p_session text,p_tenant uuid,p_service uuid,p_contract uuid,p_binding uuid,p_reason text)` → boolean。正しい所属のrowをlock、明示取消を記録。監査済み同じ取消再試行は状態不変、別scopeは拒否。更新可能列はstatus/revoked_by_operator_id/revoked_at/revocation_reasonだけ。期限到来による失効はstatusを書き換えるためのJob不要。有効期限・無効化を実効判定で即時反映。契約更新時に旧版の期間を書換えず、現行版管理の責任範囲を維持。終了した契約版の復活を通常操作として扱わず、新しい版を用いる。
- 既存`factact_private.setup_admin_overview`を適応し選択契約のbinding状態（未設定/開始待ち/有効/失効/取消）、既存recipient候補を返す。表示はサービス・契約版・期間・利用対象名/型のみ。旧契約の利用対象を候補として提示し「新契約へ引き継ぐ」選択確認で上記同一発行関数を使う。旧資格の選択・操作範囲の明示確認は既存Portal管理UIを利用しIdentityを再利用する。取込時に契約所属を暗黙生成しない。既存内部サービス単位の対象登録・Registry/初期取込・Work/電話受付は従来の承認境界を維持し、未設定を原因に旧内部業務を一律停止しない。

### 実効判定の共通関数・競合・新旧境界

`factact_private.contract_recipient_is_effective(p_tenant uuid,p_service uuid,p_contract uuid,p_recipient uuid,p_binding uuid)` → boolean（qualified tupleが一致しない/NULLはfalse）。既存のcurrent_tenant_id、tenant/service ACTIVE、契約のstatus/期間（半開区間）、現在有効な契約版が一意（異なる版が重複すればfail-closed）、Service Recipient ACTIVE・Person/Organization ACTIVE、binding.status ACTIVE・半開有効期間を全てDB現在時刻で判定。契約側有効期間の短縮・停止等は次の判定から反映。bindingの確定期限を自動延長しない。呼出roleには必要最小の関数EXECUTE、テーブルSELECT/INSERT/UPDATE/DELETE直接権限をRuntime/Portalに与えない。内部helperはPUBLIC実行禁止、既存認証境界に応じて必要なexecutorのみ。既存roleへの限定column grantsとFORCE RLSを既存ACL finalizationに追加。

書込は既存`lock_scoped_actor_authority`と`lock_service_request_context(tenant,service,contract)`の既存順序を維持し、管理発行/取消・Portal資格発行/取消・依頼作成/返信で同じrequest context lockを共有。契約/サービス/recipient/型別ownerを安定した順に行ロックし、bindingを同一txで読み直す。登録済み資格を使うread/list/notification/pushの各要求でDB実効判定、セッションへの権限snapshotだけで許可しない。競合/ロック後の不一致は拒否、部分更新なし。既存request context lockによるchannel/participant immutable key方式を適応。監査は既存audit_eventsに CONTRACT_RECIPIENT_BOUND / CONTRACT_RECIPIENT_REVOKED、actor、対象ID、契約/サービス/理由、時刻を保持。既存actor grantは内部権限の正本のまま、契約所属の正本ではない。新しい直接Person/Organization Recipient側資格、対応依頼及び3A業務Accountの新規契約scopeコマンドにはこの実効判定を必須とする（新規Person Recipient用Contact Point経路も同様）。既存Organization用Contact Point/既存内部Work等は既存認可を弱めず変更対象外経路まで一律に適用しない。既存Provider/Partnerの独立した契約参加資格、既存Portal受入、旧依頼は意味を変更しない。recipient側と合同の権限unionは禁止。契約先側または提供側が明示recipient付依頼を作成する場合もbinding必須。対象未指定の既存契約先側/提供側依頼の維持を妨げない。

### 移行と差分受入（既存5ゲート内、別Gateなし）

additive migration直後のbindingは0件。旧recipientは管理者選択候補として表示、未設定を明示。既存実顧客の契約関係を推定・自動backfillしない。合成fixtureに新しい関係のみ登録。Adminは既存対象選択→契約所属確定→対象側資格付与を一貫した画面ででき、再登録/再招待不要。既存顧客の対象側資格は初めて有効化するときにOwnerまたは認可済み管理者が確認（一括選択可）。新契約C2へのbinding発行前はC1の対象/資格でC2へアクセス拒否、C2 bindingだけでも拒否、C2資格付与後に初めて許可（本人同一、SMTP送信0、旧契約依頼は対象側非表示）。同一版・継続有効期間内の日常利用は再設定不要。期限境界/将来開始/契約停止/重複有効契約/対象停止/所属取消/再発行旧資格/他service・contract・tenant・recipient直接ID攻撃を既存AUTHテストへ追加。取消後直接URL・既存セッション・通知・Push対象なし。既存PARTNER/PROVIDER、内部業務及び旧依頼保持をREGRESSIONで確認。MODELに複合FKと履歴、ADMIN_CONTEXTに一括確定・引継ぎ・新資格の明示・未設定表示、SECURITYにRLS/ACL・競合を含める。Build/Scan/配備変更は既存Gateの必要差分以外実施禁止。

この節は承認済みの契約単位利用対象とPortal権限分離を実装可能にする設計統括の補足。契約更新に伴う自動権限引継ぎは承認されていないため禁止する。契約自動更新・請求・契約版作成機能・一般公開・Hosted DBへのMigration適用は新たに承認しない。

## 5. 管理画面（サービス起点・必要な時だけ）

1. サービス・契約先：サービスを選択/登録し契約先を指定、契約の有効性確認。現在のヘルプデスク初期契約RPCは原子的なサービス＋契約登録を維持し、他サービス型に無断転用しない。
2. サービス利用対象：既存企業/個人を選択、なければ既存Registry登録・確認導線へ。対象一覧と人物/企業の区別を表示。ポータル不要なサービスではこの設定に依存させない。
3. 運用担当者：登録済み有効Actorを再利用。必要なら内部担当者招待。対象範囲と業務権限、ポータル受付・返信担当者は別項目。受付・返信が必要な場合、サービス提供元を指定し必要な権限を設定する（契約先や利用対象を提供元として登録しない）。
4. ポータル利用者：ポータル利用時のみ。サービス→契約先→立場→利用対象（対象側のみ）→氏名/メール→必要権限を確認し招待。完了した前提条件・未設定理由・次に行う操作を同じ画面から確認できるようにする。既存サービスでも利用対象登録、受付担当者設定、招待の要否はそれぞれ可視化。提供元選択に利用対象が出ることを期待させない。

サービス選択を管理内で共有し、登録/変更後は権限・候補・一覧を正本から再取得して自動反映。手動全画面reloadに依存しない。既存の確認ダイアログ/折り畳み/管理画面ナビゲーションを流用。一覧は初期無選択のとき取得しない。サービスと契約が選択されてから、サーバ側で絞り込み、氏名・メール・立場・サービス利用対象・招待/有効/停止状態・操作を一覧化。氏名/メール検索、立場/状態絞込み、ページング（既存cursor規約、最大件数上限）。停止済みは必要時のみ表示。旧最大200件のテナント全体一覧のクライアント絞込みは不十分。登録されているが所属不明な旧Identityを名前から推定しない（別途権限確認の管理導線、誤表示禁止）。
招待フォームは一覧から「新規招待」で開く。再招待・メール変更・停止は選択行のみ、全サービスに影響する操作は既存資格を表示し、区別して確認。通常画面で生のOperator UUIDを入力させない。既存Actorの参加資格維持は安全な管理者用検索・選択へ置換し、適格性を再検証する。画面言語を変更してもAudit/DBの意味は変更しない。スマートフォン幅で操作可能とする。

## 6. 現行差分の実装契約（同一変更セット）

- apps/web/src/client/operational-setup-ui.tsx: 既存service selector、SetupOverview、send/readback、ContextDialogを流用して5節の順序/表示/依存状態を整理。既存サービス登録、party、recipient、invite、provider、scoped-grantsの安全なRPCと自己承認禁止を維持。既存Person Recipient登録経路を調査し、その経路の差分だけを使用する（現行recipientフォームが企業のみであることを設計上の型制約と誤認しない）。
- apps/web/src/client/portal-admin-ui.tsx と scoped-support-ui.tsx: 共有service/contract状態、setup mutation完了時の再取得通知、stale response抑止。既存onAvailabilityChange、api、policy-admin、ダイアログを利用。入替やscope変更時に旧対象の一覧/フォームを残さない。
- apps/web/src/server/auth/portal-admin-routes.ts: 現行GETはportal_admin_list(session,tenant)の最大200件とportal_admin_contextsを返す。既存GET互換を踏まえて、管理認可済みの候補と選択済みscopeの一覧を分離（例：同じGETに厳格なserviceId/contractProfileId/status/role/query/cursor/limit指定、無選択はitems=[]）。参照・招待・資格停止・認証停止を独立してDB認可。新規招待のrecipientId/roleの検証はZodとDBの両方で行う。旧operatorId経路の暗黙権限拡大は禁止。
- supabase/migrations/20261219000100_portal_email_identity.sqlは配備済み変更禁止。後続の未使用番号のadditive migrationで、現行portal_admin_contexts、portal_admin_list、portal_admin_invite、portal_admin_revoke、portal_identity_eligibleとService Requestの参加資格を照合し、authoritative関係から管理表示/実効資格を投影する。既存のrequire_scoped_grant_approver、tenant設定、最小権限GRANT、RLS/FORCE RLS、固定search_path、監査、失効を流用。直接テーブル権限追加・BYPASSRLS・認証の緩和は禁止。SQLの正確な型・FK・既存migration順・関数の競合は固定HEADの原本で確定してから変更する。
- apps/web/src/server/persistence/service-request-store.ts / auth/command-boundary.ts / portal-app.ts 等の実際の全request/notification/pushアクセス経路を追跡し、任意入力のscopeでなくDBの実効資格を使う。既存PARTNER/PROVIDERルートを壊さず、利用対象用資格の明示化と対象識別の差分だけを追加。新基盤・認証方式・別Portal・新サービス専用実装を作らない。
- 既存テストは意味を変更せず、ラベルや選択導線の必要変更のみ更新。実装前に当該repoのAGENTS/既存Canonicalとatlib-development-standards/mainのAGENTS.md、DEVELOPMENT_STANDARD.md、KNOWLEDGE_INDEX.mdを参照。既存成功実績を横断流用する。既存コードに不足があれば設計原則と矛盾なく必要最小の差分を実装し、契約・データを推測でマイグレーションしない。

## 7. 差分受入（既存テスト/fixture/runnerに追加）

| Gate | 合格条件 |
|---|---|
| ADMIN_CONTEXT | 既存サービス選択→契約/対象/運用担当者の状態→招待、変更後の反映、未選択0件、別サービス切替、検索・状態・ページング（200件超でも欠落/重複なし）、停止/再招待の全体影響表示。PC/390px。 |
| MODEL | 合成SONIX：契約先C、顧客企業A/B、各複数担当者。合成直接契約：企業D、社員P/Q。既存Registry再利用、企業/個人各2電話・2業務Account、所属変更・失効履歴、電話番号から権限付与なし。 |
| AUTH | 既存契約先/提供側の正当な操作維持。A↔B、P↔Q、別service/contract/tenant、直接ID・URL・通知・新規作成対象改ざんの拒否。対象不明旧依頼が対象側に非表示。複数資格/立場の明示選択、個別資格停止・全端末失効。内外API境界。 |
| REGRESSION | 既存招待→OTP→記憶→依頼作成→提供側返信/完了→アプリ通知→ログアウトの該当既存Golden/browser testを再利用。実メール再招待不要。PWA manifest等は影響する箇所のみ。 |
| SECURITY | additive migrationと既存RLS/roleの差分、DBアプリテスト、認可negative。承認済み非公開環境の境界維持。必要な場合のみ変更image単一Build/Scan（新digestは旧リスク受容の対象外）。 |

既存 tests/golden/portal-email-identity.test.ts、tests/browser/portal-login.spec.ts、既存 operational setup/service-request/Registry/Contact Point acceptanceに差分追加。現行Runbookとfixture/隔離DB再利用。既存テストサービスを重複作成しない。実顧客/SONIXデータ・実メール追加送信・Push送信・本番設定変更はこの設計承認だけでは行わない。

## 8. 証跡・配備境界

- FACTACT PR #209: [固定Portal受入](https://github.com/yoshihisahagisaka/git_KAIZEN/pull/209#issuecomment-8107689498)、[一覧改善](https://github.com/yoshihisahagisaka/git_KAIZEN/pull/209#issuecomment-8107776076)、[設定順序](https://github.com/yoshihisahagisaka/git_KAIZEN/pull/209#issuecomment-8107849495)、[汎用化](https://github.com/yoshihisahagisaka/git_KAIZEN/pull/209#issuecomment-8108331747)、[利用対象用語](https://github.com/yoshihisahagisaka/git_KAIZEN/pull/209#issuecomment-8108465463)、[立場と連絡先/アカウント](https://github.com/yoshihisahagisaka/git_KAIZEN/pull/209#issuecomment-8108552323)。
- 他レーンの既存成功実績: [Secure Send 限定実メール](https://github.com/yoshihisahagisaka/atlib-ppap-file-transfer/pull/21#issuecomment-7606718622)、Secure Guardの非公開認証/管理者受入。新メール基盤や新規環境不要。
- Owner報告: EMAIL_OTP、PORTAL_ROLE_BOUNDARY、INTERNAL_API_DENIED、REMEMBER_DEVICE、TEST_CONTRACT_BOUNDARY、REQUEST_CREATE、REQUEST_REPLY_COMPLETE、IN_APP_NOTIFICATION、LOGOUT_AND_REVOCATION PASS。PUSH DISABLED。既存受入をやり直さない。新しい立場の資格は未受入。
- 現行R4内部はIAP限定。外部R1の固定アプリdigest sha256:d1188eee7057fd797e6e8b3bb635e229704657e613ea3bba70aa380d1540f4cf のみ非公開条件付きリスク受容。PORTAL_SECURITY_DELTA=HOLD_KNOWN_CVE、正式公開・Merge・サービスインNO-GOを維持。コード変更後の新digestは別Gate。PWA実機・Push受入およびSIP/SONIX連携はそれぞれ未完了。
- 完了時は固定HEAD/差分/テストPASS FAIL SKIP/既存証跡流用/Build Scan回数/環境変更/残件をPR #209へ記録。未実行をPASSにしない。不要な再Build・再Scan・新規Cloud資産・公開設定・実メール送信禁止。
