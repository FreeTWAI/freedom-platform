# My Network 我的人脈｜同一個人有三張名片，該用哪一張？

**社畜救星 12 天開源分享・第十天**　·　Ted Huang　·　[v0.3.0](https://github.com/TED-H-com/my-network/releases/tag/v0.3.0)　·　MIT

[試做一張數位名片](https://ted-h-com.github.io/my-network/?lang=zh-TW#designer) · [打開 Web 名片夾](https://ted-h-com.github.io/my-network/?lang=zh-TW#app) · [原作 GitHub](https://github.com/TED-H-com/my-network) · [下載 AI 技能包](#下載-ai-技能包) · [English walkthrough](#english-walkthrough)

新年最怕的不是沒人找你，是有人找你，你想不起來他是誰。

Ted 把名片都塞在抽屜裡。有一次抽錯了，竟然約到競爭廠商，多開了一場 Zoom。換成手機也有另一種麻煩。對方換過兩次工作，通訊錄裡有三筆資料，哪一筆才是今天要找的人？

My Network 把三張名片放在同一個人名下。這次只用設計器內建的虛構人物，免登入、免安裝。試著把一份海圖校樣交給同事寄出，讓他只拿到協會的聯絡方式。

## 先選人，再選今天找她的原因

打開[名片設計器](https://ted-h-com.github.io/my-network/?lang=zh-TW#designer)，選「沐知嶼 Mira Chihyu Mu」。先看潮弧光譜科技這張卡。她是產品總監，辦公室在潮鐘路。這是洽談產品時用的地址。

![公司名片的現代版型，產品總監的中英文職稱並列](../../apps/portal-web/public/art/skills/my-network/company.webp)

把「聯絡人」留在原位，只換右邊的「身分」。共三個選項，自己試著填完前兩列，再和表格核對。

| 今天要談的事 | 選哪個身分 | 職稱 | 範例信箱 | 手機末三碼 |
| --- | --- | --- | --- | --- |
| 產品展示 | 潮弧光譜科技 | 產品總監 | `mira.tide@example.net` | 036 |
| **海圖校樣** | **星砂海圖共創協會** | **理事** | **`mira.charts@example.org`** | **037** |
| 海岸諮詢會議 | 澄灣市海岸諮詢委員會 | 諮詢委員 | `mira.board@example.org` | 038 |

在協會身分選「現代」和「兩者並列」。姓名沒變，職稱換成「理事 Director」，地址換成月槳街 23 號。重新整理會還原範例，先下載 SVG 和 .vcf。

![理事名片的雙語預覽、下載按鈕和 QR code 內的公開 vCard](../../apps/portal-web/public/art/skills/my-network/association.webp)

## 同事收到的檔案裡有什麼？

把 SVG 當圖片打開，再用文字編輯器開啟 `contact.vcf`，不用匯入自己的通訊錄。這次下載的 vCard 3.0 有以下四行。

```text
TITLE:理事 Director
EMAIL;TYPE=INTERNET,WORK,PREF:mira.charts@example.org
ADR;TYPE=WORK,PREF:;;澄灣市月槳街 23 號;;;;
ADR;TYPE=WORK,PREF:;;23 Moonoar St.\, Clearbay;;;;
```

找得到兩行地址嗎？再搜尋 `mira.tide`，應該找不到公司信箱。若預覽提示 QR code 已精簡，請重新核對實際保留的欄位。卡面印得下的文字，未必全都放得進 QR code。

**試著交接一句話**　「這份海圖校樣請寄給星砂海圖共創協會的沐理事，紙本寄月槳街 23 號。附件是她的協會名片。」這些都是虛構資料，練習到核對檔案就好。

## 抽屜裡又多了一張舊名片

打開 [Web 名片夾](https://ted-h-com.github.io/my-network/?lang=zh-TW#app)，拿自己做的測試名片拍照或選圖。對著原圖看姓名、組織、職稱、地址的原文與拉丁字母欄。印了什麼就留什麼，沒印英文就留空。補掃背面會填空欄，已有的錯字要自己改。把本機解出的 QR 資料和卡面對照，再儲存。

![Web 版核對名片，原圖與中英文姓名欄同時可見](../../apps/portal-web/public/art/skills/my-network/review.webp)

在桌面或自架版，打開「名片」找待確認的原圖。沐知嶼在同一家公司從產品經理升為產品總監，舊職稱可以保留在過去的紀錄。到另一個組織當理事，就另外建一個身分。如果只有同名或一張相似的臉，先查組織與聯絡方式。是否合併由你決定，符合條件的合併可以復原。使用人臉比對前請先徵得本人同意。

![名片牆可按待確認、已確認和已封存篩選](../../apps/portal-web/public/art/skills/my-network/cards.webp)

換你遞名片。看郁晨帆的兩張卡，手機號碼相同，信箱和地址卻不同。要參加協會編務會議，選右邊的主編，按「下載此身分 vCard」。

![工作室共同創辦人與協會主編各有自己的 QR code](../../apps/portal-web/public/art/skills/my-network/my-card.webp)

<details>
<summary>需要印出原圖或搬到另一台電腦？</summary>

要保留原設計，選「名片原圖列印」，勾選卡片、紙張與實際名片尺寸。範例選 A4、90 × 54 公釐，打開 PDF 後用 100% 實際大小列印，關閉「符合頁面」。

![五張名片的原圖列印設定和裁切線](../../apps/portal-web/public/art/skills/my-network/print.webp)

手機通訊錄可以用公開 vCard。完整備份留給自己還原，可能包含照片和私人備註。Web 版的 .jsonl 和安裝版的 ZIP 各有用途，無法互換。要從 Web 搬到安裝版，可用私人 vCard 4.0 保留多個身分和備註，照片需另存。

![安裝版的聯絡人匯出和資料庫備份分列兩側](../../apps/portal-web/public/art/skills/my-network/export.webp)

</details>

## 先挑適合的用法

| 入口 | 能做什麼 | 使用前留意 |
| --- | --- | --- |
| [免安裝 Web 版](https://ted-h-com.github.io/my-network/?lang=zh-TW#app) | 瀏覽器內掃描、核對、儲存。等「已備妥離線掃描」出現再離線。 | 只存於目前瀏覽器。本站資料和 .jsonl 備份未加密，換機或清除資料前先備份。 |
| [桌面版](https://ted-h-com.github.io/my-network/?lang=zh-TW#download) | 電腦上的 SQLite 和照片資料夾，支援批次整理、本機人臉比對和列印。 | 安裝檔未簽署，先讀[檔案驗證說明](https://github.com/TED-H-com/my-network/blob/d717182742e7fabce9920e62b53acdb3f0a35a28/desktop/README.md)。 |
| [自架 Docker 或 Node.js](https://github.com/TED-H-com/my-network/blob/d717182742e7fabce9920e62b53acdb3f0a35a28/README.md#三步驟開始使用) | 自己管理資料庫和存取方式，可預覽名片快手備份後匯入，也能設定 LINE 收圖及 Google 聯絡人雙向同步。 | Google 雙方修改有衝突時先核對差異。v0.3.0 的 LINE 和 Google 整合僅用模擬服務測試，實際帳戶仍待驗證。 |

啟用外部 AI 辨識時，影像和本機解出的 QR 內容會送到選定的服務商。可設定每月呼叫次數和 Token 上限，仍要留意其他計費項目。用公司名片前，先確認哪些資料可以保存、同步或交接。

## 下載 AI 技能包

- [card-to-vcf.zip](https://github.com/TED-H-com/my-network/releases/download/v0.3.0/card-to-vcf.zip) 把名片圖片或文字轉成 vCard 或 Google 聯絡人 CSV。需要能執行 Python 3 的 AI 助理，免裝 My Network。
- [my-network.zip](https://github.com/TED-H-com/my-network/releases/download/v0.3.0/my-network.zip) 查詢已有的名片庫和提醒。需先把 AI 助理連到桌面或自架版的 MCP。

兩份都由原作者發布。依[安裝說明](https://github.com/TED-H-com/my-network/blob/d717182742e7fabce9920e62b53acdb3f0a35a28/skills/README.md)解壓並保留整個同名資料夾。AI 助理可能會把輸入或查詢結果送給服務商，第一次請用虛構資料。

## 第九天的工具怎麼看第十天？

Ted 用[唬爛洨](./hulansiao.md)自測 My Network，得到 **33 分**。他回查後發現，多數提醒來自示範頁的按鈕被判為功能不完整。剛才那兩次下載就是一種核對方式。按完看看檔案有沒有產生，再打開檢查裡面的身分和地址。

你們的名片都怎麼存？抽屜、掃描 App、還是早就放棄了 XD

## English walkthrough

Open the [card designer](https://ted-h-com.github.io/my-network/?lang=en#designer). A colleague needs to mail a map proof to Mira Chihyu Mu. She works at Tidearc Spectra and also serves on the board of the Starsand Chartmakers Guild. Which card should your colleague get?

1. Keep Mira selected. Change **Role** from Tidearc Spectra to Starsand Chartmakers Guild. Choose **Both** to see the original script and Latin text together.
2. Download the SVG and .vcf. Open the latter as text. Look for Director, `mira.charts@example.org`, and two address lines containing 月槳街 23 號 and 23 Moonoar St. The company email should be absent.
3. Try the same exercise with Cera Yu in the screenshots below. The phone number stays the same. Which email should an editor use?

![Cera Yu has two public cards, one per role](../../apps/portal-web/public/art/skills/my-network/my-card-en.webp)

<details>
<summary>Review and back up cards in the installed version</summary>

Use the card wall to check the source image before linking a new role. Keep uncertain matches for review.

![Filter the card wall by review status](../../apps/portal-web/public/art/skills/my-network/cards-en.webp)

Share a public vCard for one role. Keep the full backup private. The browser app stores data locally and uses a separate, unencrypted backup format. External AI services may receive card images and QR data when enabled.

![Contact exports and private backups have separate controls](../../apps/portal-web/public/art/skills/my-network/export-en.webp)

</details>

原作與示範畫面 © 2026 TED-H-com · [MIT 授權](https://github.com/TED-H-com/my-network/blob/d717182742e7fabce9920e62b53acdb3f0a35a28/LICENSE) · [English documentation](https://github.com/TED-H-com/my-network/blob/d717182742e7fabce9920e62b53acdb3f0a35a28/README.en.md)
