# 社群資料協調

透過 PR 新增或更新有邀請網址的社群入口。附管理者確認及公開來源，不提交私人對話或個資。

編輯 groups.ts 對應穩定 id，核對完整名稱與 https 邀請網址後才列入入口；沒有網址則不列出。只接受 line.me、discord.gg、discord.com、facebook.com、www.facebook.com。不可猜測網址；邀請是否有效仍需管理者確認。原有入口共用 communityLinks，不另建副本。

新增工作入口須使用既有 TabId，更新五語短說明並跑 runtime 測試。頁面描述的是參與方向，不從群聊推定完成進度。

未來管理員線上編輯連結只是提案，需要另外設計 schema、API、權限、稽核與驗證。本次完全未實作，不授予任何後端或部署權限。
