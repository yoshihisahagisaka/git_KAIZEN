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
Organization/Person → 複数の業務Account（利用システム、アカウント識別子、状態、有効関係）。既存Person HAS_ACCOUNT Account、Account BELONGS_TO Application等のTyped RelationとRegistryを流用。企業のアカウントも企業との明示的な関係で表現し、担当者を推定しない。既存実装で未対応の関係だけを正規の経路に追加する。パスワードや秘密をこの管理画面に保存しない。
業務Account、Contact Point、Portal Email Identityは別。企業は個別本人認証の複数ポータル利用者を持てる。1人が複数サービス/立場を使う場合は資格を明示し、同一認証主体を重複作成しない。既存の生存email/operator一意性・OTP・端末記憶・失効を維持する。複数ログインメールを同一人に付与する機能は今回の業務アカウント複数化とは別であり、要件なく実装しない。

## 4. ポータル立場と境界

| 立場 | 許可する対象 |
|---|---|
| 契約先側担当者 | 明示的に許可されたサービス×契約の依頼。既存PARTNERの契約境界・操作権限を維持 |
| 利用対象側担当者（企業） | 明示資格のある該当Organization Recipientの依頼のみ |
| 利用対象本人（社員等） | 明示資格のある該当Person Recipientの依頼のみ |
| 提供側運用担当者 | 既存PROVIDER参加権限・内部入口の認証と権限の範囲のみ |

認証主体と資格を分離し、資格は tenantId + serviceId + contractProfileId + role（契約先側/利用対象側）+ recipientId（利用対象側は必須）+ actor/identity と有効期間・操作の組。Organization/Person Recipientは既存Service Recipient IDを参照、契約下の正しい対象であることをサーバ/DBで強制。契約先側にrecipientIdを混ぜない。立場・契約が複数ならログイン後に許可されたコンテキストを明示選択（単一のみ既存の自動選択可）。任意IDやUIの選択肢は権限証明にならない。
現在のPARTNERは契約単位であり、利用対象側の資格を同じPARTNERに割り当てるのは禁止。Service Requestに利用対象を明示関連付け、一覧・詳細・作成・返信・状態・通知/未読・リンク遷移・将来のPush配送・購読取消を同じ実効資格に照らして判定する。対象不明の既存依頼は既存契約先/提供側の正当な閲覧を維持、利用対象側への自動公開禁止。本人の所属、電話、メール、企業名文字列を根拠に過去依頼を割当しない。契約/対象/資格の失効後、直接URL・既存セッション/端末でも拒否。別契約/別Tenantは禁止。資格停止と本人認証全体の停止を分け、後者は全サービス・端末に影響することを確認表示する。既存メール・認証・内部API拒否、CSRF、RLS、SECURITY DEFINERの制約を維持する。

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
