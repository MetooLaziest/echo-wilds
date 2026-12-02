# 给《回声原野》投稿

有一个点子就可以开 Issue。怪兽可以从一句设定开始，比如「雨停后才出洞的小兽，紧张时会把尾巴撑成一把伞」。技能可以从三格分镜开始，画清楚动作从哪里发起、落在哪里、命中后有什么变化。[投稿怪兽](https://github.com/MetooLaziest/echo-wilds/issues/new?template=monster.md) · [投稿技能特效](https://github.com/MetooLaziest/echo-wilds/issues/new?template=skill-effect.md)

## 已经做好了素材？

可以直接发 Pull Request，在说明里贴上预览图和希望使用的署名。如果之前开过 Issue，附上编号，让看过草图的人也能找到成品。

- **怪兽立绘**。现有怪兽使用一张伙伴头像、一张面向玩家的对手图和一张背向玩家的出战图。草图阶段提交一个角度就够了。可对照苔耳狐的 [头像](web/art/grove.webp)、[对手图](web/art/grove-front.webp) 和 [出战图](web/art/grove-back.webp)。
- **技能特效**。GIF 或视频适合展示节奏。游戏里的成品使用透明 PNG 图集，等大帧从左往右、从上往下排列。请附单帧宽高、列数、总帧数，以及哪一帧适合静态展示。可以参考 [撞击图集](web/art/fx/tackle.png)、[播放参数](web/effects.js) 和 [现有招式清单](docs/技能动效.md)。

## 从投稿到加入游戏

先在 Issue 或 PR 里讨论怪兽会出现在哪里、训练家能从动作中读出什么。方向合适后，投稿人或其他贡献者可以接着补图、接入代码，并贴一段游戏内预览。维护者确认画面表现和素材授权后，通过合并 PR 收录。

请注明素材作者和希望展示的名字。原创素材请确认同意按项目的 MIT 许可证发布。使用第三方素材时，请附原始链接和许可文本，方便核对能否再分发，并在收录时保留署名。现有特效的署名记录可以作为参考。[项目许可证](LICENSE) · [现有素材署名](web/art/fx/NOTICE.md)
