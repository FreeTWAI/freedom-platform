# AI-Intune ｜ 哪台機器已經五小時沒回報了？

社畜救星 12 天開源分享・第八天　·　機隊查水表　·　Ted Huang　·　v0.3.1　·　Apache-2.0

[開啟雙語示範](https://ted-h-com.github.io/AI-Intune/demo/) · [原作 GitHub](https://github.com/TED-H-com/AI-Intune) · [繁中說明](https://github.com/TED-H-com/AI-Intune/blob/53d64002bfc2ea1cd883a0bd5f18500b3f12bae9/README.zh-TW.md) · [English walkthrough](#english-walkthrough)

輪到你交班。兩台機器同時亮警報，一台失去聯絡，另一台還在回報。請各寫一行，讓下一班知道發生了什麼、證據在哪裡、接著該查什麼。

整個練習只用作者的靜態示範。12 台機器和 2 位管理員都是範例資料，表單不會送出。遇到連結回到展示目錄，直接選下一個畫面即可。

## 01　先查誰沒回報

[儀表板](https://ted-h-com.github.io/AI-Intune/demo/dashboard.zh-Hant.html)只把納入狀態評估的裝置算進分母。受管 11 台，正在回報 9 台。看見 9／11，還不能斷言有兩台已經關機。

![儀表板的受管裝置、正在回報與異常裝置計數](../../apps/portal-web/public/art/skills/ai-intune/dashboard.webp)

在[待處理事項](https://ted-h-com.github.io/AI-Intune/demo/attention.zh-Hant.html)找到 **eval-linux-02**。最後一次回報距今 5 小時，清單也列出磁碟警告。兩件事有沒有關係，還得查。自架版可以填理由後確認收到或延後處理。這只會暫停提醒，問題加重或時間到了就會再提醒。

![同一台機器的失聯和磁碟警告列在一起](../../apps/portal-web/public/art/skills/ai-intune/attention.webp)

## 02　在線上，設定也正確嗎？

換到 [build-runner-01 的心跳](https://ted-h-com.github.io/AI-Intune/demo/device.zh-Hant.html#monitor)。分開問四件事：Hub 最後何時收到回報？裝置量到了什麼？管理員指派了什麼？工作完成後驗證了什麼？

![心跳紀錄顯示回報間隔與裝置量測](../../apps/portal-web/public/art/skills/ai-intune/device.webp)

在[裝置組態](https://ted-h-com.github.io/AI-Intune/demo/configuration.zh-Hant.html)看全隊。只有裝置回報的指紋與 Hub 算出的指派設定指紋相同，才算套用。未回報的那一台沒有證據可供比對。

![10 台已套用，1 台未回報](../../apps/portal-web/public/art/skills/ai-intune/configuration.webp)

## 03　找出角色能做的事

在[裝置的 AI 政策](https://ted-h-com.github.io/AI-Intune/demo/device.zh-Hant.html#ai-policy)查 **build-agents**。逐一核對傳遞、套用、檢查、生效，再看受管檔案清單。自架時須另外安裝原則輔助程式，讓它驗證 Hub 的簽章並套用指定項目。管理員核准復原後，若檔案又被改動，輔助程式會拒絕覆寫。

![AI 政策中的四個狀態與受管檔案](../../apps/portal-web/public/art/skills/ai-intune/ai-policy.webp)

打開[角色修訂 1](https://ted-h-com.github.io/AI-Intune/demo/ai-role.zh-Hant.html)。讀取建置紀錄和發布建置產物，哪個需要核准？對照「允許」和「需要核准」兩列。

![build-agents 的職責、工具和核准條件](../../apps/portal-web/public/art/skills/ai-intune/ai-role.webp)

## 04　分清日預算和短時間用量

回到 [AI 用量](https://ted-h-com.github.io/AI-Intune/demo/device.zh-Hant.html#ai-usage)。今天的 16,260 個詞元都集中在最近 15 分鐘。日預算還有 33,740 個詞元，短時間速率已過高。先對照同時段的工作紀錄，再判斷是否要處理。

![日預算內及 15 分鐘速率過高同時出現](../../apps/portal-web/public/art/skills/ai-intune/usage.webp)

交班可以這樣寫：

| 機器 | 看到的證據 | 下一步 |
| --- | --- | --- |
| eval-linux-02 | 5 小時未回報，另有磁碟警告 | 核對主機連線和可用空間，等新回報再判讀。 |
| build-runner-01 | 日用量 16,260／50,000，最近 15 分鐘速率過高 | 核對建置工作與用量發生時間，查有沒有重複執行。 |

## 05　部署前，還缺什麼證據？

先看[裝置合規性](https://ted-h-com.github.io/AI-Intune/demo/compliance.zh-Hant.html)。沒有被指派規則的裝置要另外列出。

![8 台符合、2 台不符合，1 台未指派](../../apps/portal-web/public/art/skills/ai-intune/compliance.webp)

打開 [canary 部署](https://ted-h-com.github.io/AI-Intune/demo/deployment.zh-Hant.html)。兩張工作單成功，還有一張沒開始。推進 stable 前要另外核對獨立驗證者的報告。

![小批部署的執行進度](../../apps/portal-web/public/art/skills/ai-intune/deployments.webp)

最後看[稽核紀錄](https://ted-h-com.github.io/AI-Intune/demo/audit.zh-Hant.html)。在自架環境，可以依裝置和執行者追查變更。AI operator 透過 clawctl-operator 的 MCP 入口依權限操作，部署變更須先預覽、確認再套用。

![稽核紀錄提供裝置 ID、結果和執行者篩選](../../apps/portal-web/public/art/skills/ai-intune/audit.webp)

## English walkthrough

Open the [read-only demo](https://ted-h-com.github.io/AI-Intune/demo/). The console uses sample data for twelve machines and two administrators. Forms do not submit.

1. In [Attention](https://ted-h-com.github.io/AI-Intune/demo/attention.html), find **eval-linux-02**. Record the five-hour gap and the disk warning separately. The cause of the gap is still unknown.
2. Check [build-runner-01](https://ted-h-com.github.io/AI-Intune/demo/device.html#ai-policy). Read Delivered, Applied, Checked and In effect for the build-agents role. Which action in the [role document](https://ted-h-com.github.io/AI-Intune/demo/ai-role.html) requires approval?
3. In [AI usage](https://ted-h-com.github.io/AI-Intune/demo/device.html#ai-usage), compare 16,260 tokens today with the 50,000 daily budget. All 16,260 arrived in the last 15 minutes. Check which build ran during that window.
4. Write one handoff line per machine. Include the evidence and the next check. Before promoting a [canary deployment](https://ted-h-com.github.io/AI-Intune/demo/deployment.html), look for an independent verifier's report.

## 自架與來源

Hub 需要 Linux 伺服器。受管裝置主動以 HTTPS 連到 Hub，無須為 agent 開放入站連接埠。作者平常使用 Linux，macOS 和 Windows 的安裝、升級、回滾有 CI 紀錄，長期實機使用仍待驗證。練習不需要連入自己的機隊。實際使用前請先讀[部署指南](https://github.com/TED-H-com/AI-Intune/blob/v0.3.1/docs/DEPLOY-OSS.md)、[AI 角色](https://github.com/TED-H-com/AI-Intune/blob/v0.3.1/docs/AI-POLICY.md)與 [MCP 操作說明](https://github.com/TED-H-com/AI-Intune/blob/v0.3.1/docs/OPERATOR-AGENT.md)。

十張操作畫面取自 Ted Huang 的 [AI-Intune 示範](https://ted-h-com.github.io/AI-Intune/demo/)，按原比例轉為 WebP。原作適用 [Apache License 2.0](https://github.com/TED-H-com/AI-Intune/blob/v0.3.1/LICENSE)。技能書封面由自由工坊另製。
