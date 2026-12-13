# FACTACT D4-B1 SONIX ONE Hosted Synthetic 実行資産

作成日: 2026-12-13 (Asia/Tokyo)
状態: 実行資産・隔離受入完了 / Hosted 書込み未実施 / Product Owner 実行承認待ち

## 1. 固定対象

- Source baseline: `51ed84213fd5062a8a27c505e6c6963b3a7a0a57`
- Hosted database: `pj-factact / factact-staging-pg17 / factact_staging`
- Database contract: PostgreSQL 17, Migration 75, FORCE RLS 57/57
- Application: `factact-private-d3j1r2-oidc`, traffic 100%
- 既存Tenant、Product Owner Operator/Identity、Grant Approverは変更しない。

## 2. 追加Operator登録資産

`scripts/hosted-additional-operator-bootstrap.ts` は、既存Tenantへ本人確認済みGoogle Identityを持つ追加Operatorを1件だけ登録する。

- strict approval / proof schema
- Google issuer/subject/email完全一致、proof 10分以内
- ACTIVE Tenantと既存ACTIVE Grant Approver本人の一致
- SCOPED、Role 0件、`request_portal_only`明示
- 一接続・一Transaction・Advisory Lock
- 対象Tenant限定の一時Policyを同一Transaction内で作成・回収
- Operator、login-default Identity、Auditを原子的に登録
- exact replayは`EXISTS`、部分・異内容・別Identityは拒否
- 失敗時は全Rollback。既存Operator/Identity/Role/Authorityを更新しない

Receptionは`request_portal_only=false`、外部回答者は既存D1契約どおり`true`とする。共用アカウント、メールのみの登録、合成subject、Session注入は使用しない。

## 3. 初期前提データ資産

`scripts/hosted-sonix-synthetic-prerequisites.ts` はD4-B固定manifestだけを登録する。

- Organization A/B/Partner/Provider: 4
- Caller Person A/B: 2
- Service: 1
- Contract Profile: 1
- Organization Recipient A/B: 2
- Service Request channel: 1
- participant: Reception(PROVIDER) / External responder(PARTNER) 各1
- Audit: 1

空DB用`seed.sql`は使用しない。固定ID衝突、部分登録、既存値差異は拒否する。問い合わせ、Work、Response、Knowledge Candidate、Grantは作成しない。通常業務データは既存Command/APIで作成する。

`scripts/hosted-sonix-bootstrap.ts` と固定Digestの `scripts/hosted-sonix-bootstrap.Dockerfile` が、対象Project/Instance/Database、Migration 75、FORCE RLS 57、非SUPERUSER Migration Principalを実行前にread-backする。デフォルトでは承認フラグなしに実行できない。

Serviceの契約OrganizationはPartner、Service Request channelのProviderはProvider、PartnerはPartnerとする。Caller PersonとOrganization RecipientはCustomer A/Bだけに関連付ける。

## 4. Authority残差（未確定）

以下は過去のD4-B1検討案であり、業務用7 Grantは承認確定済みではない。SERVICE単位の受付権限を含むAuthority再整理が完了するまで発行を禁止する。

| Actor | Scope | Object | Operations |
| --- | --- | --- | --- |
| Reception | Recipient A | SUPPORT | CREATE, READ, UPDATE, APPROVE |
| Reception | Recipient A | REGISTRY | READ |
| Reception | Recipient A | PROCEDURE | READ |
| Reception | Service | KNOWLEDGE | READ, CREATE |
| Handoff/Reviewer | Recipient A | SUPPORT | READ, UPDATE, APPROVE |
| Handoff/Reviewer | Recipient A | REGISTRY | READ |
| Handoff/Reviewer | Service | KNOWLEDGE | READ, REVIEW, APPROVE |

Receptionの`APPROVE`は、支援対象企業のHuman confirmationを実行する既存D1経路に必要であり、過剰付与ではない。Service Request参加権限はGrantではなくparticipant契約であり、External responderはPARTNER participantだけを持つ。Product Ownerへ業務Grantを付与しない。

## 5. 手順書運用の確定

現行の手順書作成・公開APIはADMINかつINTERNAL_V1を要求する。SCOPED ActorやProduct Ownerを自動昇格しない。

D4-B Hosted初回受入では次を分離する。

1. 作成・公開のAuthority/監査受入は既存非SUPERUSER隔離テストを証跡として再利用する。
2. Hosted参照受入に必要な合成PUBLISHED手順書と非公開DRAFT FAQは、業務Actor登録・初回Grantとは別の限定前提データmanifestとして後続承認対象にする。
3. 前提Fixture投入は管理APIによる公開受入を意味しない。合成表示、履歴、Audit、DRAFT非公開を個別にread-backする。
4. 正式運用の手順書管理者と職務分離は別Gateとし、今回INTERNAL_V1を付与しない。

したがって、現行D4-B1実行資産はProcedure行をまだ作成せず、Authorityの抜け道も追加しない。

## 6. 初回Reception受入パッケージ

最初に使用するGoogleアカウントはProduct Ownerが指定するReception用1件だけとする。

実行順序:

1. IAP未許可状態で拒否を確認する。
2. 指定アカウントだけをIAP accessorへ追加する。
3. 既存Google verifierで本人確認し、10分以内に追加Operator bootstrapを1回実行する。
4. 独立read-backでSCOPED、Role 0、Identity exact match、Audit 1、既存データ不変、一時Policy 0を確認する。
5. 固定Synthetic前提データbootstrapを1回実行し、exact replayがno-opであることを確認する。
6. Product Ownerの新規Verified SessionからRecipient A限定SUPPORT READ Grant 1件を正規APIで発行する。
7. Customer Aの非空結果、Customer B拒否、Lifecycle Audit、Human Approval Audit、Management Receipt、冪等性を確認する。
8. 正規APIで取消し、取消直後のCustomer A拒否を確認する。
9. 初回PASS後も上記7 Grantへ自動進行せず、Authority再整理と別途承認を待つ。

固定初回Grant request IDは既存D4-B packageの`d4b...0701`、取消は`d4b...0702`を使用する。Grant発行・取消を直接SQLで行わない。

必要なProduct Owner入力はReception用Googleアカウントのメール（Chat/Gitへ保存しない）と、本人による通常Googleログインだけである。issuer/subjectは検証済みproofから取得し、事前推測しない。

## 7. STOP / Rollback / 終了

次のいずれかでSTOPする: 固定HEAD/Tree/Image/DB契約不一致、ID衝突、既存Operator/Identity差異、proof期限切れ、IAP拒否未成立、部分登録、一時Policy残留、Customer B可視、Audit/Receipt不足、外部通知有効化。

失敗時はTransaction Rollbackし、手動SQL補正、自動retry、DB初期化を行わない。受入終了時はSynthetic Grantを正規APIで取消し、IAP追加とSynthetic Identity/Operatorの終了処理は事前承認した限定手順だけで行う。監査履歴は削除しない。

## 8. 隔離受入

- Typecheck: PASS
- Unit: 153 PASS（うちD4-B1固定Target Gate 2件）
- D4-B1 Golden: 6 PASS（PostgreSQL 17、非SUPERUSER Migration Principal）
- DB Golden全回帰: 522 PASS / 55 files
- Build: PASS
- Browser全回帰: 58 PASS（初回はFixture TRUNCATE deadlockで57 PASS/1 FAIL、対象単独PASS後の全件再実行で58/58 PASS）
- exact replay、proof期限/不一致、承認者不在、partial/different、portal-only、Rollback、一時Policy回収を確認
- D1 SONIX一連業務とK2 Knowledge独立ReviewをBrowser全回帰で維持
- 完成ImageのローカルBuild/Trivyは、このWindows実行主体にDocker/Trivy CLIが存在しないため未実施。Hosted登録・実行承認前の必須Gateとして残す
- Hosted DB/IAM/IAP/Identity/Grant/Applicationへの書込み: なし

SECURITY_NO_GO、Merge NO-GO、正式サービスインNO-GOを維持する。
