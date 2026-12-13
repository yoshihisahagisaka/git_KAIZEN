# FACTACT D4-B SONIX ONE Hosted Synthetic業務受入・実行承認パッケージ

作成日: 2026-12-13（Asia/Tokyo）
状態: **準備完了 / Hosted書込み未実施 / Product Owner承認待ち**

## 1. 固定対象

| 項目 | 固定値 |
| --- | --- |
| Source Commit | `99eb6e31fd6ee77bf4b91f69b2368c5e4f7af89b` |
| Source Tree | `7a31593b4c171a28f6289b0433a6b6a2731cf24c` |
| Application OCI Index | `sha256:0553079f5a09d5d5ba7ed6663f3fbbe7c4b63967abfc45d6650390f43f857a1a` |
| Cloud Run Revision / Traffic | `factact-private-d3j1r2-oidc` / 100% |
| Hosted DB contract | Migration 75、FORCE RLS 57/57、Business/Identity/Grant Executor 49/10/4 |
| Existing authority state | Grant Approver 1、Scoped Grant 0、Management Request 0 |

2026-12-13のread-only read-backでRevision、Traffic、Image Digestは上表と一致した。
Cloud Run IAP resourceの`roles/iap.httpsResourceAccessor`許可memberは現在1件である。
値・個人識別子は証跡へ出力していない。

## 2. 固定Synthetic ID・投入件数

既存atLIB Tenant、Product Owner Operator/Identity、Grant Approverは既存IDをread-backして参照するだけで、
更新しない。以下は新規Synthetic専用IDである。

| Object | Fixed ID | 件数 | 識別名 |
| --- | --- | ---: | --- |
| Customer A Organization | `d4b00000-0000-4000-8000-000000000101` | 1 | `SONIX-D4B-CUSTOMER-A` |
| Customer B Organization | `d4b00000-0000-4000-8000-000000000102` | 1 | `SONIX-D4B-CUSTOMER-B` |
| Partner Organization | `d4b00000-0000-4000-8000-000000000103` | 1 | `SONIX-D4B-PARTNER` |
| Provider Organization | `d4b00000-0000-4000-8000-000000000104` | 1 | `SONIX-D4B-PROVIDER` |
| Customer A Caller Person | `d4b00000-0000-4000-8000-000000000201` | 1 | `SONIX-D4B-CALLER-A` |
| Customer B Caller Person | `d4b00000-0000-4000-8000-000000000202` | 1 | `SONIX-D4B-CALLER-B` |
| Service | `d4b00000-0000-4000-8000-000000000301` | 1 | `SONIX-D4B-SERVICE` |
| Contract Profile | `d4b00000-0000-4000-8000-000000000302` | 1 | `SONIX-D4B-CONTRACT-V1` |
| Recipient A / B | `d4b00000-0000-4000-8000-000000000311` / `d4b00000-0000-4000-8000-000000000312` | 2 | Organization recipient |
| Reception Operator | `d4b00000-0000-4000-8000-000000000401` | 1 | `SONIX-D4B-RECEPTION` |
| Handoff/Reviewer Operator | `d4b00000-0000-4000-8000-000000000402` | 1 | `SONIX-D4B-REVIEWER` |
| External responder Operator | `d4b00000-0000-4000-8000-000000000403` | 1 | `SONIX-D4B-PARTNER-RESPONDER` |
| No-authority Operator | `d4b00000-0000-4000-8000-000000000404` | 1 | `SONIX-D4B-NO-AUTHORITY` |
| Isolated Tenant / Actor | `d4b00000-0000-4000-8000-000000000501` / `d4b00000-0000-4000-8000-000000000502` | 1+1 | Cross-tenant deny only |
| Service Request channel | natural composite key | 1 | synthetic provider → synthetic partner |
| Service Request participants | natural composite keys | 2 | provider / partner |
| Procedure page request ID | `d4b00000-0000-4000-8000-000000000601` | 1 | PUBLISHED procedure |
| FAQ page request ID | `d4b00000-0000-4000-8000-000000000602` | 1 | DRAFT FAQ |

問い合わせ、Work、Response、Service Request、Knowledge Candidate等の業務IDは正規Commandが生成する。
実電話番号は使わず、CTIは予約済み合成番号と`synthetic` sourceだけを使用する。

Serviceの契約OrganizationはPartner (`...0103`) とする。Service Request channelのProviderはProvider (`...0104`)、PartnerはPartner (`...0103`) とする。CallerとRecipientはCustomer A/B (`...0101` / `...0102`) のみに関連付ける。

初期前提データの最大新規件数は、Tenant 1、Organization 4、Person 2、Service 1、Contract 1、
Recipient 2、Operator 5、Identity 5、Service Request channel 1、participant 2である。
Procedure/FAQ以降は正規Commandで記録する。

## 3. Hosted Identity Gate

隔離Fixtureのsubject、Session、Cookieは使用しない。業務受入には次の5つの承認済みGoogleテストIdentityが必要である。

1. Reception
2. Handoff / independent Reviewer
3. External responder
4. No-authority negative actor
5. Cross-tenant negative actor

現在のIAP許可memberは既存Product Owner 1件だけであり、上記5件の利用可能性・IAP許可は未成立である。
アカウント値はGitへ保存せず、承認記録で固定する。各Identityは通常のGoogle OIDC本人確認、
既存Hosted Operator bootstrap、ACTIVE/login-defaultの独立read-backを経る。
メールだけによる登録、自動Operator作成、自動Role付与は禁止する。

必要なIAP追加はこの5アカウントに限定し、D4-B実行承認のIAM差分として明示する。

## 4. Actor / Authority固定表

全Grantの`serviceId`、`contractProfileId`は上記固定IDとし、`effectiveUntil`は受入終了予定時刻
（開始から最大24時間）に固定する。Grant理由は`SONIX D4-B synthetic acceptance`とする。

| Actor | scope_kind | recipient | object_kind | operations | Grant数 |
| --- | --- | --- | --- | --- | ---: |
| Reception | SERVICE_RECIPIENT | A | SUPPORT | CREATE, READ, UPDATE, APPROVE | 1 |
| Reception | SERVICE_RECIPIENT | A | REGISTRY | READ | 1 |
| Reception | SERVICE_RECIPIENT | A | PROCEDURE | READ | 1 |
| Reception | SERVICE | - | KNOWLEDGE | READ, CREATE | 1 |
| Handoff/Reviewer | SERVICE_RECIPIENT | A | SUPPORT | READ, UPDATE, APPROVE | 1 |
| Handoff/Reviewer | SERVICE_RECIPIENT | A | REGISTRY | READ | 1 |
| Handoff/Reviewer | SERVICE | - | KNOWLEDGE | READ, REVIEW, APPROVE | 1 |
| External responder | - | - | none | none | 0 |
| No-authority | - | - | none | none | 0 |
| Cross-tenant | its own Tenant only | - | none in atLIB | none | 0 |

上表は過去のD4-B検討案であり、業務用7 Grantは承認確定済みではない。SERVICE単位の受付権限を含むAuthority再整理が完了するまで発行を禁止する。

External responderは`service_request_participants`のPARTNERとして`can_create/read/respond=true`、
ReceptionはPROVIDERとして同権限を持つ。Service Request参加権限をScoped Grantと混同しない。
Product OwnerはGrant Approverのままで、業務Grantを付与しない。

## 5. 初回Grant実受入

後続業務Grantとは分離して、ReceptionへCustomer A限定SUPPORT Grantを1件だけ発行する計画である。

- issue requestId: `d4b00000-0000-4000-8000-000000000701`
- scope: `SERVICE_RECIPIENT` / Recipient A
- object_kind: `SUPPORT`
- operations: `READ`
- API: `POST /api/admin/scoped-grants`
- revoke requestId: `d4b00000-0000-4000-8000-000000000702`
- API: `POST /api/admin/scoped-grants/{grantId}/revoke`

同じVerified Session・Origin・CSRF境界で、同一issue再送の同一ID、異payloadの409、
Lifecycle Audit、Human Approval Audit、Management Receipt、Customer B拒否、取消直後拒否を確認する。
直接SQLによるGrant発行・取消は行わない。初回受入がPASSしても、Authority再整理と別途承認が完了するまで業務用7件を発行しない。

## 6. 投入方法とTransaction境界

1. **Read-only Gate**: 固定HEAD/Tree/Image/Revision/Traffic、Migration 75、RLS 57、Executor、
   Grant Approver 1、Grant 0、Management Request 0、Backup/PITR、外部送信OFF、固定ID衝突0を照合。
2. **Identity/Operator**: 5名を1名ずつ既存Hosted initial Operator bootstrapで登録する。
   各処理は一接続・一Transaction・Advisory Lock・一時Policy同一Transaction回収とする。
3. **初期前提データ**: 通常CommandがないTenant/Organization/Person/Service/Contract/Recipient/
   Service Request channel/participantだけを、固定manifestを入力とする限定Bootstrap 1 Transactionで登録する。
   空DB用`seed.sql`は使わない。対象表以外のPolicyやデータに触れない。
4. **Procedure/FAQ、問い合わせ、対応、Knowledge、Service Request**: 既存Applicationの正規Command/APIを使用する。
5. **Grant**: 既存Product Ownerの新規Verified Sessionで正規発行/取消APIだけを使用する。

限定BootstrapはD3-J1の実績と同じく、対象Tenantをtransaction-localに固定し、一時Policyを同一Transactionで
作成・回収する。失敗時は全Rollbackし、自動Retry、部分再開、手動SQL補正を行わない。
実行資産は別途固定Commit/Image/SHA-256とSecurity scanを承認対象にする。

## 7. 業務受入・否定試験

D1の順序を再利用する: 合成CTI受付 → Caller/beneficiary分離 → Customer A確定 → PUBLISHED手順参照
（DRAFT非公開）→ 対応・Follow-up → Service Request往復 → 専門回答・引継ぎ → Close/Reopen/Reclose
→ Knowledge候補・独立Review → XLSX出力 → Grant取消。

否定試験はCustomer B、No-authority、Cross-tenant、直接ID指定、取消後アクセス、XLSX scopeを確認する。
TeamsはIntent保存まで、Web Pushは保存まで、Public Intakeと外部transportはOFFのままにする。
実電話、実顧客情報、外部通知を使用しない。

## 8. Backup、STOP、終了処理

実行直前に既存Backup/PITRの成功・復旧可能時点を確認し、不足時はSTOPする。

STOP条件:

- 固定資産・DB契約・件数・Digestの不一致
- Google本人確認/IAP/Identity bindingの未成立
- 固定ID衝突、既存atLIB Identity/Operatorへの差分
- 一時Policy残存、部分登録、Audit不成立
- Customer B/Cross-tenant情報の可視化
- 外部送信有効、Credential/実識別子のログ露出
- 既存Grant/Management Requestが0でない

終了時は全Synthetic Grantを正規APIで取消する。Synthetic Operator/Identityは既存status変更契約で
INACTIVE化する候補とし、実行前に正規Commandの有無を再確認する。正規Commandがない場合は停止し、
限定管理手順を別承認する。監査履歴、Work、Response、Knowledge、Service RequestはDELETEしない。

## 9. ローカル鍵Cleanup残差

対象Path:

- `C:\Users\YoshihisaHagisaka\Documents\Codex\d3j2r3-ssh\id_ed25519`
- `C:\Users\YoshihisaHagisaka\Documents\Codex\d3j2r3-ssh\id_ed25519.pub`

OS Login公開鍵は不存在、他経路で未使用。隔離主体による再試行は終了した。
公開鍵所有者は`atl2024011\CodexSandboxOnline`、秘密鍵所有者は現隔離主体からACL読取不能である。
Windows管理者が上記2ファイルだけに対して所有権/Full Controlを取得し、SHA-256・内容を表示せず削除後、
`Test-Path`がfalseであることを確認する。親ディレクトリや既存SSH鍵のACLは変更しない。

## 10. 実行承認が必要な事項

このパッケージは現時点で**実行NO-GO**である。Product Owner承認には以下を含める必要がある。

- Googleテストアカウント5件の本人確認・Operator/Identity登録
- IAP accessorを上記5件だけ追加するIAM差分
- 初期前提データ限定Bootstrapの実装・固定・隔離受入・Hosted 1回実行
- 初回Grant発行/取消。業務用7 GrantはAuthority再整理と別途承認が完了するまで発行対象外
- 非公開HostedでのD1相当シナリオ1回
- 合成Operator/Identity停止の正規手順
- 証跡read-backと一時資産回収

Migration、Application build/deploy、Traffic、OAuth、Secret、既存Operator/Identity/Grant Approver、
外部通知、実データ、Merge、正式サービスインは承認対象外とする。
`SECURITY_NO_GO`を維持する。
