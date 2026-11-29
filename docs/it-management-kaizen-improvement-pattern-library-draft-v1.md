# IT経営KAIZEN — 改善パターンライブラリ設計 v0.1

Status: **ACTIVE DRAFT — 内部設計・検討用（個別パターン未承認）**
Date: 2026-11-29
Parent: docs/17-it-management-kaizen-business-service-canonical-v1.md; docs/74-it-management-kaizen-design-decision-investment-method-v1.md; docs/75-design-assessment-act-option-scenario-roadmap-output-standard-v1.md
Implementation checkpoint: atlib-sales-tools Draft PR #144, HEAD 381fa3f8585d1577a48f93601455521e72b94410; operator scoped regression 121/121 PASS. No implementation or delivery authorization in this draft.

## 1. Purpose / decisions from design discussion

- 3×6 Methodを改善パターン体系の中核とする。18項目の採点表・固定施策ではない。
- 王道の改善手法をatLIBの内部知識として蓄積し、AIなしでも候補の抽出・選択・組み合わせ・計画作成が可能な仕組みを目指す。
- コンサルタントは顧客の事実、改善の選択、優先度、投資時期、年度末に目指す企業の姿を判断する。AIは任意の補助。顧客が最終的なACTをDecisionする。
- 顧客向け出力は「何をするか」「何に予算をかけるか」「会社がどう変わるか」が年度ごとに思い描けることを重視する。
- 既存ACT、Scenario、Investment、Plan、C4 Roadmapは再利用。年度単位の同じ情報の再入力をやめる。共通前提は集約し、異なる情報は比較する。未確認・重要なリスクを隠さない。
- 内部ライブラリの具体的な適用条件、判断ロジック、組合せは内部資産。成果物では必要な顧客固有の根拠・説明を提示する。

## 2. Boundaries

Canonical 74/75を継承する。FUTURE → FACT/UNKNOWN → GAP → ROOT CAUSE → DESIGN(3×6) → ACT OPTIONS → SCENARIO → ROADMAP → HUMAN DECISION → ACT → CHANGE/NEW FACT → REVIEW。
Patternは一般知識、ACT Optionは顧客固有の候補、Decisionは人の判断、Actual CHANGEは検証済みの結果。互いに置き換えない。
原因仮説を確定しない。一般知識を顧客FACTとしない。未確認を不存在・0円・安全としない。根拠なく投資額/削減率を生成しない。atLIB受注に誘導しない。何もしない/Hold/追加調査も有効。

## 3. 3×6 Design Space

正式な既存コード値を再利用する。
Domain: TECHNOLOGY(技術), OPERATION(運用), MANAGEMENT(管理)。
Lens: ELIMINATE(なくす), AUTOMATE(自動化する), STANDARDIZE(標準化する), DELEGATE(任せる), RETAIN(残す), ORGANIZE(整える)。
Patternは主領域1つ＋関連領域、主視点＋関連視点を持ち得る。実装済みACTはarea単数、lenses複数なので主領域を対応させる。関連領域を理由なく別ACTに複製しない。
18セルは探索・偏り確認用。セルの充足や採点を受入条件にしない。

## 4. Pattern card (draft logical contract, not DB design)

| Field | Purpose |
|---|---|
| patternId, revision, status | 安定識別子・版・DRAFT/REVIEWED/RETIRED。個別の版を参照 |
| title, primaryDomain, lenses, relatedDomains | 顧客が理解できる改善名と3×6分類 |
| purpose / expectedValue | 一般的な改善目的・期待する経営価値 |
| applicability / requiredEvidence | 適用を検討する条件、確認する事実 |
| exclusions / alternative | 適用しない条件、代替・維持・Hold |
| activities / sequence | 標準的な活動、実施順序（顧客に応じ調整） |
| prerequisites / dependencies | 実施前に満たす条件、関連パターンとの順序関係 |
| risks / safeguards | 典型リスク、対応策 |
| verification | Baseline・ACT後の確認方法、指標候補（目標数値は顧客根拠がある場合のみ） |
| investmentTargets | 投資対象・数量/単価/作業工数など算定要素。金額なしも可 |
| knowledgeBasis / review | 一般知識、社内レビュー、匿名化した実績など由来を区別 |

初期カードはDRAFT、一般的な改善知識の仮説。実績に基づく有効性は未検証。顧客適用は別の判断。

## 5. 候補抽出と適用判断（AI非必須）

1. 顧客FUTURE、期待状態、FACT/UNKNOWN、GAP、原因仮説を入力し、参照できる状態にする。
2. 改善対象の領域と関係を確認。技術が存在するか、運用が実施されているか、管理で実施・効果が確認されているかを分ける。技術不足を運用不足から推測しない。
3. 3×6の視点から候補パターンを検索・絞り込み。最初は手動選択と明示的な条件判定。既存のFACTフィールドが実際に利用可能な場合に限り、将来、型付けされた条件で決定論的に抽出。
4. 必須根拠が欠ける場合は要確認候補とし、確認事項を示す。既知の適用除外なら対象外と理由を残す。条件が合う場合も「候補」であり、推薦や実行承認ではない。
5. コンサルタントが適用/見送り/追加調査を選択し、顧客固有の根拠・目的・活動・変更点を確認。パターンの版を固定して既存ACT候補に展開。パターンなしの個別ACTも許容。
6. 既存ACTの根拠検証、Review State、Blocked precedenceを維持する。パターン選択は根拠不足の解除にならない。
7. 候補順序は安定した表示順。スコア・自動順位・自動選定なし。FUTUREを優先基準として人が判断。

### 5.1 3領域の関係の例（仮説）
バックアップ設備あり・実行記録なし → 技術導入の前に運用の確認。
実行記録あり・失敗の追跡/復元試験なし → 管理と運用を確認。
設備なし → 重要データ、復旧要件、既存サービスの代替手段を確認して技術・運用・管理のACT候補を組み立てる。
存在・実施・管理は別の事実。UNKNOWNの状態から欠如と断定しない。

## 6. 3階層の組み合わせ

Pattern（再利用知識） → ACT Option（顧客固有） → Scenario（複数のACT候補の組み合わせ） → Plan（順序・年度・投資）。
組み合わせパターンは再利用できる構成例。依存関係は「前提必須」「先行推奨」「並行可能」「代替候補」を区別し、必須条件を満たさないときは未確認/保留として提示。条件の妥当性は案件ごとに確認。循環、相反する選択、同じACT・費用の二重計上を検出する。
シナリオ数や期間は固定しない。「現状活用・段階改善・抜本改善」は比較例で、常に3案を要求しない。
Patternの順序は標準例であり、法令・契約・事業継続上の制約や緊急性が優先。ACTは人が選ぶ。

## 7. 年度別改善計画（入力の再設計）

| 入力 | 扱い |
|---|---|
| 年度/順序、テーマ | コンサルタントが設定 |
| 取り組み | シナリオ内のACTを選択・配置。必要なら分割/継続 |
| 年度末に目指す企業の姿 | コンサルタントが顧客のFUTUREから具体化。成果保証ではない |
| 予算の使い方 | ACTと既存投資情報を参照。年度の投資対象を説明 |
| 年度別金額 | 既存一定条件から導出、変動は根拠付き試算。推測不可 |
| リスク/効果確認/条件 | ACT・Scenarioから参照。年度固有の差分のみ入力 |
| 見直し条件 | 共通条件を一度設定、年度固有の差分のみ |
| 未確認事項 | 実在するものを表示、未知/未入力/なしを区別 |

既存ScenarioPlanの必須文章をそのまま入力フォームにしない。参照から解決する共通情報と個別差分のモデルを検討。既存ドメイン契約の変更・移行は別途Fit/Gapと承認後。
投資配分は算定根拠がある内訳のみ表示する。一定費用の36か月仮定は延長しない。年度ごとの内訳不明なら説明/未算定、グラフを作らない。
顧客向け改善計画は、年度ごとの主な取り組み・予算の使い方・期待する会社の姿・金額・次の判断条件を中心にする。共通前提は一度、年度固有リスク・未確認は該当箇所に示す。Year 1は判断候補、Year 2以降は再判断対象。契約/確定計画ではない。

## 8. 実装Fit/Gap（PR #144時点）

- ActOptionCandidateには area/lenses, future, gapIds, rootCauseHypothesisIds, description/why, expectedChange/verificationApproach, assumptions/dependencies/risks, actorCandidates がある。既存の候補モデルを置換しない。
- 未実装: 版付きPattern参照、適用判断の根拠、パターンの依存/代替関係、年度別ACT参照と差分入力、投資対象の内訳参照、共通前提の表示集約。
- 既存D1/D2/D3、Investment、Scenario Plan、C4 Roadmap、見積機能は利用。画面・DB・API・AI連携の方式はこの段階では確定しない。
- FACTACTは実行・検証・NEW FACTの継続管理。ライブラリの一般知識をFACTACTの顧客FACTへ自動登録しない。顧客データを匿名化・利用権限確認せず共有しない。実績還元はレビュー経由。

## 9. Pilot acceptance (proposed)

AIなしで事実に沿った候補検索・比較・段階計画が作れるか。候補根拠と未確認を説明できるか。別のコンサルタントが同じケースから同等の候補を見つけ、異なる判断を説明できるか。転記回数と所要時間を測る。既存の審査を弱めない。
顧客が「何に投資し、何が変わり、次に何を判断するか」を自分の言葉で説明できるか。重複文章を減らしてもリスク・重要な前提・未確認が残るか。数値や実績の捏造なし。売上/LTV/品質改善の効果は実測までUNKNOWN。
最初に具体的な架空ケースで候補の不足・粒度・重複・適用除外を検証し、次に承認済みの実務ケースで評価。個別Patternの承認・版管理はPilot結果を踏まえて行う。

## 10. Next step

別紙の初期パターン候補を精査し、改善対象単位、適用条件、除外条件、組み合わせ、再判断ロジックを固める。いきなり新DB・巨大マスター・AI自動提案を作らない。
このDraftはCanonical 74/75を変更しない。設計方針の承認後、該当Canonicalに正式Decisionを反映し、Sales Toolsへの最小実装Handoffを作る。
