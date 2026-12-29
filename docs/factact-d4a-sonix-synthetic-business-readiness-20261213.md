# FACTACT D4-A SONIX ONE Synthetic業務受入準備（2026-12-13）

## 1. 固定条件

- Source HEAD: `eff2bb3d0128fb990ea57414c6c1900b13ad8581`
- Hosted Migration: 75（過去Runbookの34件・73件は当時の履歴）
- FORCE RLS: 57/57
- Business / Identity / Grant Executor: 49 / 10 / 4関数
- Hosted Revision: `factact-private-d3j1r2-oidc`（Traffic 100%）
- Grant Approver: 1、Scoped Grant: 0、Management Request: 0
- 本工程ではHosted DB、IAM、Application、Trafficを変更しない。

## 2. 既存受入証跡とD4-A限定受入

| 経路 | 再利用する証跡 | 非SUPERUSER Migration条件 | D4-A判定 |
| --- | --- | --- | --- |
| Registry / Change→Verify→Commit | Core V1、Registry Executor、Device/JOIN Golden | 専用Executor受入済み | PASS（再実行不要） |
| Identity / Session | Hosted identity/session RLS、D3-J1-R5 | Migration 74・Hosted実測済み | PASS |
| Scoped Grant | `scoped-grant-management.test.ts`、D3-J2-R1～R3 | Migration 75、10/10およびHosted Approver登録済み | PASS（実Grantは未実施） |
| SUPPORT | `support.test.ts` | D4-Aで非SUPERUSER Migration Fixtureへ固定 | 69/69 PASS |
| Procedure | `procedure-pages.test.ts` | 同上 | 5/5 PASS |
| Knowledge | `knowledge-workspace.test.ts` | 同上 | 2/2 PASS |
| Service Request / Teams Intent | `service-request-commands.test.ts` | 同上 | 6/6 PASS |
| SONIX統合シナリオ | `sonix-operational-acceptance.spec.ts` | 既存D1 Browser証跡 | PASS（Hosted実機は後続） |
| Excel出力 | `support-report-xlsx.test.ts` とD1 Browser | 既存Application受入 | PASS |
| MOT/TEL | `cti-reception.test.ts` | 合成受付契約 | PASS、実機接続は後続 |
| Web Push | 既存request push保存テスト | 保存のみ | PASS、外部送信は無効 |

D4-Aの限定差分は、既存4テストのDB生成を
`testDatabase({migrationAsNonSuperuser:true})`へ変更しただけである。業務コード、Schema、
Migration、権限、期待値は変更していない。4ファイル82件がPostgreSQL 17でPASSした。

## 3. Syntheticデータ候補

既存Fixtureの固定ID体系を利用し、Hosted投入時は専用prefixと承認記録で識別する。
既存Tenant、本人Operator、Identity、Grant Approverは更新しない。

| 区分 | 候補件数 | 識別・用途 |
| --- | ---: | --- |
| 合成顧客Organization | 2 | `SONIX-D4A-CUSTOMER-A/B`、顧客分離確認 |
| 合成担当者Person | 各1 | 実名・実連絡先を使わない |
| Service / Contract | 各顧客1 | SONIX受付対象とAuthority scope |
| 業務Operator | 4 | 受付、Reviewer、権限なし、別Tenant（全て合成） |
| Procedure / FAQ | 各1 | DRAFTとPUBLISHEDを区別 |
| SUPPORT問い合わせ | 顧客ごと1以上 | 継続、予定、エスカレーション、Close/Reopen/Reclose |
| Service Request | 1 | 専門担当への引継ぎ |
| Grant | 受付Actorへ顧客A限定1 | 発行・範囲外拒否・取消・取消後拒否 |

投入は一接続・一Transactionとし、既存の空DB向け`seed.sql`をHostedへ適用しない。
固定ID衝突、対象Tenant、既存件数を適用前に照合し、衝突・部分登録時はSTOPする。

## 4. Actor / Authority設定表

| Actor | Identity | Authority | 許可する受入操作 |
| --- | --- | --- | --- |
| Product Owner | 既存ACTIVE login-default | Grant Approverのみ | 合成Actorへの限定Grant発行・取消 |
| 受付担当 | 新規合成Identity候補 | 顧客AのSUPPORT/REGISTRY等をScoped Grantで限定 | 受付・対応・参照 |
| Reviewer | 新規合成Identity候補 | 必要なReview操作のみ | 独立Review、Procedure/Knowledge確認 |
| 権限なしActor | 新規合成Identity候補 | なし | 拒否確認のみ |
| 別Tenant Actor | 隔離合成Tenant | 対象Tenant内のみ | 顧客A/BおよびatLIB境界拒否 |

Grant Approver登録は業務Authorityを付与しない。業務Operator追加、Identity binding、
Role、Grant対象はHosted書込み承認パッケージで個別に固定する。

## 5. SONIX一連受入シナリオ

1. 合成電話受付を記録する（実電話・外部発信なし）。
2. 顧客Aの支援対象企業を確定し、顧客Bが参照不能であることを確認する。
3. PUBLISHED手順書を参照し、DRAFTが通常利用に現れないことを確認する。
4. 対応を記録し、継続・次回確認予定を設定する。
5. Service Requestで専門担当へ引き継ぎ、受付・応答履歴を確認する。
6. Teams/Web PushはIntent/保存まで確認し、外部送信しない。
7. Close、Reopen、再Closeと履歴不変性を確認する。
8. Excelを出力し、顧客・Tenant scope外の行がないことを確認する。
9. 顧客A限定Grantを取消し、直後に業務アクセスとExcel出力が拒否されることを確認する。
10. Lifecycle/Human Approval/Management Receipt/Auditを照合する。

## 6. 顧客・運用側から必要な情報

- 顧客・担当者CSVの列定義、文字コード、必須値、重複判定キー
- 承認済み受付スクリプト、手順書、FAQと版・責任者
- エスカレーション先、受付時間、応答SLA、責任終了条件
- 受付担当、Reviewer、運用責任者と職務分離
- MOT/TELテスト番号・接続方式・利用可能時間（実番号は証跡へ記録しない）
- Teams通知先と外部送信開始承認
- 対象端末、OS、ブラウザ、ネットワーク/IAP利用条件
- Excel必須項目、並び順、保管・廃棄ルール
- 研修対象者、Google Sites教材の承認版、開始判定者

未承認資料は正式手順として登録しない。

## 7. Hosted Synthetic業務受入の一括承認パッケージ

次工程で承認が必要な変更は次に限定する。

1. 固定した合成Organization/Person/Service/Contract/Operator/Identity/Procedure/Workの登録。
2. 既存Grant Approverによる顧客A限定Grant 1件の発行と取消。
3. 非公開Hosted Applicationで上記シナリオを1回実行。
4. Teams、Web Push、Public Intakeなど外部送信機能をOFFのまま維持。
5. 件数、固定ID、Audit、RLS、Grant取消後拒否の独立Read-back。
6. 合成データは監査証跡として保持するか、正規Commandによる終了・失効のみとし、直接DELETEしない。

実行前Gateは、HEAD/Revision/Traffic/Migration 75/FORCE RLS 57、Grant Approver 1、
Grant 0、Management Request 0、固定ID衝突0、Backup/PITR、外部送信OFFの完全一致とする。
不一致、実データ混入、Authority不足、部分登録、Audit失敗はSTOPし、手動補正しない。

## 8. Cleanupと残存Gate

- D3-J2-R3のOS Login公開鍵は不存在を確認済みであり、他経路では未使用。
- ローカル一時鍵2件だけのACL是正・削除を試行したが、現在の隔離実行主体では両方とも
  `Access is denied`。既存鍵・親ACL・GCP資産は変更していない。削除完了までは残差として扱う。
- 後続Gate: Logout直後の保護API拒否、IAP未許可ユーザー拒否、Callbackログ最小化、
  OIDC Secret v1の扱い、正式職務分離、Backup/Recovery訓練、固定Application Image最終Security Gate。

`SECURITY_NO_GO`、Merge NO-GO、正式サービスインNO-GOを維持する。
