# 火山 MediaKit 视频处理工具

插件处理已有视频，支持精细化字幕擦除、智能水印擦除、场景增强和生成式增强。场景增强提供 720p、1080p、2K、4K 四档。

后端从生成的 `volcengine-mediakit.yingce-plugin` 包加载，不依赖系统内置 `host:` 适配器。

所有 provider 均为 `processing`，不要求提示词。后台通过「工作台工具 → 视频处理」导入四个默认停用的模型，确认渠道、密钥、价格和模型开关后再开放首页入口。

| Provider | 能力 | 入口 |
| --- | --- | --- |
| `volcengine-mediakit-enhance-video` | video | 视频节点「画质增强」 |
| `volcengine-mediakit-subtitle-erase` | video | 首页去字幕 |
| `volcengine-mediakit-watermark-remove` | video | 首页去水印 |
| `volcengine-mediakit-enhance-standard` | video | 首页画质增强标准版 |
| `volcengine-mediakit-enhance-pro` | video | 首页画质增强专业版 |

完整接口见 [docs/interface.md](docs/interface.md)。
