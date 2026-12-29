# FACTACT — Common Service Operating Context Decision

Status: Product Owner confirmed  
Date: 2026-12-13

## 1. Product positioning

FACTACTは、atLIBが提供する複数のサービスにおけるWork、Fact、Observation、Evidence、Decision、Authority、Change、Knowledgeを共通管理するService Operating Platformである。

特定のサービスや顧客案件に専用化しない。

## 2. Commercial terminology

情シスKAIZENを現行の独立した販売商品名として扱わない。

一般的なヘルプデスク業務は、IT経営KAIZEN 運用支援に含まれる業務として扱う。

既存内部識別子JOSYS_KAIZENは、今回の名称整理を理由に変更しない。

## 3. Common service structure

以下は同じFACTACT Coreを使用する。

- IT経営KAIZEN 運用支援：atLIB → 契約企業 → 社員
- SONIX ONE：atLIB → SONIX → 会員企業
- Secure Send：atLIB → Secure Send → 契約企業

Service、Organization、Contract Profile、Service Recipientの意味を維持する。

商品・サービスと企業を同じEntity型として扱わない。

## 4. Recipient and Caller

Service Recipientは契約上の支援対象である。

支援対象はPersonまたはOrganization等として表現する。

Caller、所属Organization、Service Recipient、Work Owner、Action Actorは独立した概念である。

Callerの所属、電話番号、メールアドレスから契約上の権利やAuthorityを自動付与しない。

## 5. Common contact management

既存Organization、Person、Contact Pointを使用する。

企業および個人には複数の電話番号を登録できる。

企業には複数の担当者が所属できる。

同一Tenant内で、サービスごとの顧客・担当者・電話番号マスターを重複作成しない。

既存の確認・訂正・失効・履歴管理契約を維持する。

## 6. Future product support

Secure Send等の問い合わせ対応にもFACTACTを利用する方針とする。

各製品固有の機能、契約・課金・運用情報の正本は、それぞれの責任システムに維持する。

FACTACTではサービス提供に必要なContext、Human Work、Decision、Evidence、Knowledge等を扱う。

具体的な外部連携、契約同期、サービス識別の実装方式は、別途Canonical Fit/Gapに基づき確定する。

今回のDecisionは将来の連携実装を承認するものではない。

## 7. SONIX synthetic acceptance

合成Provider、合成SONIX、会員企業A/Bを区別する。

Serviceの契約Organizationは合成SONIXとする。

Service RequestのProviderは合成atLIB、Partnerは合成SONIXとする。

会員企業A/BはOrganization Recipientとする。

既存Core、Authority、Migrationを変更せず、Synthetic前提データを是正する。

## 8. Development governance

FACTACTの既存CanonicalとBusiness Decisionを最優先する。

ChatGPT側で意味構造、仕様、処理方式、コード、テスト、受入条件を確定する。

Codexは確定した設計の組み込み・検証・承認済み操作を担当する。

テストPASSを理由として、FACTACTの意味構造を変更してはならない。
