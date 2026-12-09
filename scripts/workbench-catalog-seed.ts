const imageRefs = {
  product: "0445ed7bced1a61fdaa4f73d5c53d1f6",
  fashion: "b3f1c822978bcf6f5d0bc0b3e1a64833",
  beauty: "638f9ce1f53fc4032378cf0ef5bb8d92",
  bag: "a996ec9314ef33d40ec1106e471426b7",
  coffee: "02960243dac877ed674c67c73a2d8626",
  food: "faaedd952b3fb5f5141b57fbe18c02af",
  tech: "ea777fa92a86a9ecd2b799e182717d86",
  man: "ef87854ec79c91ed743193983e186604",
  city: "bc835fd14e7418c6e2c9f7c9f2d3da54",
  interior: "e5727d30e239f25cc01dcdb9b275c847",
  forest: "dd1b57b5a50cc97d9a4aba408af4cc97",
  film: "0f64216d407eb6e19788e4c6ccfd1e18",
};

const sources = {
  ecommerce: [
    "https://github.com/dlazy-ai/ecommerce-skills",
    "https://github.com/xianyu110/ecommerce-image-skills",
    "https://www.reddit.com/r/comfyui/comments/1u783i6/built_a_product_catalog_photo_generator_with_3/",
    "https://www.reddit.com/r/comfyui/comments/1o2a3yu/looking_for_a_workflow_to_create_product/",
  ],
  video: [
    "https://help.runwayml.com/hc/en-us/articles/39789879462419-Gen-4-Video-Prompting-Guide",
    "https://help.runwayml.com/hc/en-us/articles/42460036199443-Text-to-Video-Prompting-Guide",
    "https://help.runwayml.com/hc/en-us/articles/35694045317139-Gen-4-Image-Prompting-Guide",
    "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
  ],
};

// kind|category|key|name|focus|input 1|input 2|sample image
const rows = `
image|product|product-white-hero|商品白底主图|把商品置于纯白无缝背景中央，完整呈现轮廓、真实颜色、材质和包装细节，使用柔和棚拍光与克制自然投影|商品原图||product
image|ecommerce|product-soft-shadow|商品柔影主图|清理背景并重建柔和接触阴影，不改变商品外观、比例、标签与配件|商品原图||product
image|ecommerce|product-angle-set|商品多角度套图|依据同一商品参考生成正面、侧面、背面和斜侧角度，结构、颜色、纹理及标识保持一致|商品原图|细节参考图|tech
image|ecommerce|product-macro-detail|商品细节微距|突出材质纹理、做工、接口或关键部位的微距商业摄影，保留真实边缘与比例|商品原图|细节参考图|bag
image|ecommerce|fashion-on-model|服装平铺上身|将平铺服装自然穿到模特身上，衣型、印花、缝线、纽扣和颜色逐项忠实保留|服装平铺图|模特姿势参考|fashion
image|ecommerce|fashion-lookbook|服装上身套图|为同一套服装生成正面、侧面、背面和行走姿态，保持模特身份、衣着与摄影光线一致|服装图|模特参考图|fashion
image|ecommerce|fashion-colorway|服装颜色变体|只替换服装主色或指定配色，锁定版型、面料纹理、模特、姿势、背景和裁切|服装原图||fashion
image|ecommerce|shoe-on-model|鞋履上脚图|将鞋款自然穿在模特脚上，鞋型、鞋底纹路、鞋带、配色与左右脚细节保持一致|鞋商品图|模特姿势参考|product
image|ecommerce|bag-scale-lifestyle|包袋手持比例场景|展示包袋真实尺寸与肩背/手提关系，保留包型、五金、缝线和品牌细节|包袋原图|模特参考图|bag
image|ecommerce|jewelry-wear|饰品佩戴图|把饰品自然佩戴于人物身上，准确保持镶嵌、链节、比例和金属色，不增加宝石|饰品原图|佩戴部位参考|fashion
image|ecommerce|skincare-packshot|护肤品棚拍主图|为瓶罐构建干净专业的美妆棚拍，标签文字与包装结构必须按参考保留，不臆造功效|护肤品原图||beauty
image|ecommerce|skincare-texture|护肤质地细节图|以凝露、乳霜或精华质地为视觉重点，瓶身标签保持清晰且不生成未经证实的成分或功效|护肤品原图|质地参考图|beauty
image|ecommerce|cosmetic-swatch|彩妆色号展示|展示指定色号在皮肤/色卡上的真实观感，维持颜色准确，不添加未提供的色号或宣传文案|彩妆商品图|色号参考图|beauty
image|ecommerce|perfume-still-life|香水氛围静物|以玻璃反射、液体色泽和高级布光构建香水静物广告，瓶体与标签保持原样|香水瓶原图|品牌氛围参考|beauty
image|ecommerce|coffee-packaging|咖啡包装场景图|表现咖啡包装、豆粒和冲煮情境，袋型、标签、净含量与印刷位置严格匹配原图|咖啡商品图|场景参考图|coffee
image|ecommerce|food-menu-hero|食品菜单主图|将菜品拍成自然可食用的菜单主视觉，准确呈现份量、配料和器皿，不凭空增加食材|食品参考图|器皿参考图|food
image|ecommerce|drink-cold-scene|饮料冰感场景图|呈现杯身、饮料颜色、冰块与冷凝水的清爽广告静物，不改变包装或液体实际颜色|饮料商品图|背景参考图|food
image|ecommerce|furniture-room|家具空间主图|将家具自然放入尺度可信的居家空间，家具结构、尺寸比例、颜色和面料保持参考一致|家具商品图|室内空间参考|interior
image|ecommerce|home-decor-vignette|家居软装搭配图|用合理比例与克制道具呈现家居用品使用情境，商品是主角，避免遮挡商品关键结构|家居商品图|空间风格参考|interior
image|ecommerce|electronics-packshot|数码商品主图|突出设备机身、接口、按键和真实材质，屏幕保持干净且不伪造界面或品牌文字|数码商品图||tech
image|ecommerce|appliance-in-use|小家电使用场景|展示小家电真实使用姿态与合理空间关系，机身比例、按钮和线缆结构保持准确|家电商品图|使用场景参考|tech
image|ecommerce|packaging-lineup|包装套系陈列|将同一品牌的不同包装有序陈列，统一光线、机位与比例，逐一保留每个 SKU 标签|多款包装图||beauty
image|ecommerce|listing-benefit-layout|电商详情卖点版式|围绕已确认卖点规划主体、局部特写和留白区域，文字区只留干净空白供后期排版，不生成乱码|商品图|品牌风格参考|product
image|ecommerce|vertical-product-page|竖版商品详情视觉|按移动端竖屏阅读顺序安排主视觉、材质细节和场景图，商品外观一致且保留安全留白|商品图|详情页参考|beauty
image|ecommerce|campaign-key-visual|电商活动主视觉|为活动海报生成商品主视觉与可编辑留白，使用指定色彩层级，不生成促销数字、价格或伪文字|商品图|品牌色参考|bag
image|short-video|ugc-cover-product|商品 UGC 封面图|构建可信的手持开箱/使用封面，商品清晰可辨，人物动作自然，预留后期标题区|商品图|人物/手势参考|coffee
image|short-video|short-ad-cover|竖屏短广告封面|围绕一个明确商品卖点做强主体竖版封面，主体位置适配平台裁切，留白给后期标题|商品图|视觉风格参考|product
image|ecommerce|campaign-ab-variants|商品广告 A/B 变体|在保持 SKU 和品牌不变的前提下，生成两种不同构图/背景方向用于创意测试，不虚构产品利益点|商品图|品牌参考图|bag
image|product|product-background-replace|商品换背景|只替换环境背景与地面光影，商品形状、颜色、标签、透视及附件像素级忠实|商品原图|目标背景参考|product
image|ecommerce|fabric-detail-board|面料与工艺细节板|用近景展示织法、面料厚度、接缝与纽扣，细节必须来自参考图，不补造隐藏工艺|服装原图|工艺细节参考|fashion
image|ecommerce|beauty-routine-scene|美妆日常场景图|把产品置入简洁日常护理台面或浴室场景，包装标签可辨，避免暗示医疗或未证实功效|美妆商品图|场景参考|beauty
image|ecommerce|electronics-lifestyle|数码产品生活方式图|将设备融入真实办公/通勤场景，机身与屏幕不变形，显示内容保持抽象或空白|数码商品图|环境参考|tech
image|ecommerce|product-size-context|商品尺寸参照图|通过常见物体或手持关系帮助理解商品尺寸，比例明确，不虚构标注数值|商品图|尺寸参照物|bag
image|ecommerce|product-collection-grid|商品系列陈列图|为同一系列商品生成统一背景、间距和阴影的整齐组合陈列，避免产品互相遮挡|系列商品图||product
image|ecommerce|beauty-flatlay|美妆平铺组合图|俯拍排布产品、包装和少量真实配件，保持每件商品标签方向与外观清楚|美妆商品图|配件参考|beauty
image|ecommerce|food-ingredient-story|食品原料故事图|以产品和已知原料构建清晰静物叙事，不添加配方中未确认的成分或健康承诺|食品商品图|原料参考图|food
image|people|portrait-realism|人物写真真实感增强|修复人像光影、发丝与皮肤细节，保留原人物身份、年龄、肤色和自然纹理|人像原图||fashion
image|scene|background-replace|人物/商品换背景|只替换背景并匹配透视、接触阴影和环境光，主体结构与细节保持不变|主体原图|目标背景图|interior
image|enhancement|image-restoration|图片修复与清晰化|提升清晰度、去除压缩噪点并恢复边缘，不重画文字、商标、五官或商品结构|待修复图片||film
image|enhancement|style-transfer-reference|统一视觉风格参考|把参考图的色彩、笔触、光线和质感迁移到目标画面，构图和主体身份保持|目标图|风格参考图|film
video|ecommerce|product-hero-motion|商品广告英雄出场|单镜头缓慢推进至商品，商品保持静止且标签清晰，背景光线轻微流动，结尾停留完整主视觉|商品首帧|运动参考视频|product
video|ecommerce|product-orbit|商品缓慢环绕展示|镜头围绕静置商品平稳移动约四分之一圈，维持商品结构、透视、包装文字和背景连续|商品首帧|商品多角度参考|tech
video|ecommerce|product-macro-push|商品细节微距推进|镜头缓慢推近指定材质/接口并保持焦点稳定，商品不变形，微距结束时留出清晰细节|商品细节首帧|细节参考图|bag
video|ecommerce|fashion-fabric-motion|服装面料动态展示|模特保持自然站姿，轻微转身带动衣料产生真实褶皱，衣型、印花和颜色锁定|服装首帧|模特参考图|fashion
video|ecommerce|fashion-model-turn|服装模特转身展示|模特从正面缓慢转向侧面并回望镜头，单一连续动作，衣着与身份保持一致|模特首帧|服装参考图|fashion
video|ecommerce|shoe-walk-demo|鞋履步态展示|脚步自然向前两步，镜头低位跟拍鞋面和鞋底，鞋款结构、左右脚及步态连续|鞋履首帧|鞋款参考图|product
video|ecommerce|bag-lifestyle-walk|包袋通勤动态展示|人物自然行走并轻微摆动手提包，镜头平稳跟随，包型、五金与手部接触保持稳定|包袋首帧|模特参考图|bag
video|ecommerce|jewelry-light-motion|珠宝微光动态展示|镜头缓慢侧移，珠宝反射光轻柔掠过，宝石数量、形状、镶口与佩戴位置不变|饰品首帧|饰品细节图|fashion
video|ecommerce|serum-drop-demo|精华滴管产品镜头|滴管缓慢抬起并落下一滴透明液体，瓶身和标签固定，动作简洁、液体比例真实|产品首帧|包装参考图|beauty
video|ecommerce|skincare-routine|护肤品使用动作演示|手部将产品轻放于台面并做一次简单取用动作，包装保持准确，不暗示治疗效果|产品首帧|使用步骤参考|beauty
video|ecommerce|perfume-mist|香水喷雾广告镜头|手指轻按喷头，细雾在侧逆光中短暂显现，瓶体、标签和液体颜色不改变|香水首帧|品牌光线参考|beauty
video|ecommerce|coffee-pour|咖啡冲煮动态镜头|热水稳定注入咖啡滤杯，蒸汽轻微升起，镜头缓慢推进，器具比例和咖啡颜色真实|咖啡首帧|器具参考图|coffee
video|ecommerce|food-steam-closeup|食品热气特写|镜头轻推近刚出锅的菜品，蒸汽自然上升，配料与摆盘保持原样，不突然增减食物|菜品首帧|菜单参考图|food
video|ecommerce|unboxing-sequence|商品开箱动作|双手平稳打开包装并露出商品，包装印刷不变，动作按顺序完成且不跳帧|包装首帧|商品/包装参考图|coffee
video|ecommerce|appliance-action|小家电功能动作展示|设备完成一个明确的开关/运行动作，按键和结构固定，镜头记录状态变化，不生成界面文字|家电首帧|产品细节图|tech
video|ecommerce|furniture-room-reveal|家具空间揭示镜头|镜头从局部平稳后退显露完整房间与家具，空间尺寸可信，家具结构和材质不变|家具首帧|空间参考图|interior
video|ecommerce|electronics-detail-demo|数码产品环绕特写|镜头从机身侧边移动到接口特写，屏幕保持抽象纯色，按钮数量与机身轮廓固定|数码首帧|接口细节图|tech
video|short-video|vertical-product-hook|竖屏商品三秒钩子|开场立即看到商品与一个清晰动作，镜头快速但平稳推进，商品全程在竖屏安全区内|商品首帧|广告节奏参考|product
video|ecommerce|handheld-product-demo|手持商品使用演示|手部拿起商品并展示一个真实使用动作，手指数目自然，包装文字和商品外观锁定|商品首帧|手部/动作参考|bag
video|ecommerce|product-end-card-motion|商品广告收尾停留|镜头轻微推近后稳定停留在完整包装主视觉，背景保持干净，结尾留白供后期加文案|商品首帧|品牌背景参考|beauty
video|ecommerce|spotlight-packshot|商品聚光棚拍动态|背景保持静止，柔和聚光从侧面扫过商品表面并结束于均匀主光，商品不旋转变形|商品首帧||product
video|ecommerce|product-compare-motion|商品前后状态对照镜头|按用户提供的两种真实状态做平稳左右对照，不添加性能结论、数值或未经证实的效果|状态A首帧|状态B参考图|tech
video|ecommerce|product-360-still|单品静帧转展示视频|以商品原图为首帧，只做缓慢镜头环绕/推拉与灯光变化，严禁重绘商品细节|商品首帧|商品参考图|product
video|short-video|image-to-video-motion|参考图轻动作动画|保留参考图构图与主体身份，仅添加呼吸、微风或轻微镜头运动等一种低幅度动作|参考首帧|运动參考视频|forest
video|scene|flower-motion-study|花植轻风运镜|以花朵近景为主体，微风带动花瓣和叶片轻轻摆动，镜头缓慢侧移并保持柔和自然光|花植首帧|运动参考视频|forest
video|scene|environment-reveal|环境空间揭示视频|从局部平稳移动到完整空间全景，建筑结构、地标、透视和光源方向保持连贯|环境首帧|空间参考图|interior
video|short-video|camera-motion-study|镜头运动测试|对同一静态主体测试一种明确机位运动，主体不变形，背景透视连续，不叠加多余动作|测试首帧|机位参考图|film
video|short-video|abstract-transition|短片氛围转场|在两个给定画面之间用一种克制的光线/焦点转场连接，保留主体轮廓与色彩关系|转场首帧|目标帧|city
`.trim().split("\n").map((line) => line.split("|"));

const imageIds: Record<string, string> = { ...imageRefs };
const imageUrls: Record<string, string> = {
  product: "https://images.unsplash.com/photo-1542291026-7eec264c27ff",
  fashion: "https://images.unsplash.com/photo-1534528741775-53994a69daeb",
  beauty: "https://images.unsplash.com/photo-1608248543803-ba4f8c70ae0b",
  bag: "https://images.unsplash.com/photo-1548036328-c9fa89d128fa",
  coffee: "https://images.unsplash.com/photo-1495474472287-4d71bcdd2085",
  food: "https://images.unsplash.com/photo-1546549032-9571cd6b27df",
  tech: "https://images.unsplash.com/photo-1606220945770-b5b6c2c55bf1",
  man: "https://images.unsplash.com/photo-1500648767791-00dcc994a43e",
  city: "https://images.unsplash.com/photo-1519608487953-e999c86e7455",
  interior: "https://images.unsplash.com/photo-1600210492486-724fe5c67fb0",
  forest: "https://images.unsplash.com/photo-1448375240586-882707db888b",
  film: "https://images.unsplash.com/photo-1485846234645-a62644f84728",
};

const tools = rows.map(([kind, categoryId, key, name, focus, inputOne, inputTwo, sampleKey], index) => {
  const sampleResourceId = imageIds[sampleKey] || imageIds.product;
  const video = kind === "video";
  const keywords = [...new Set([name, categoryId, "电商", video ? "图生视频" : "生图", ...focus.split(/[，、； ]/).filter((word) => word.length > 1).slice(0, 8)])].slice(0, 20);
  const slots = [{
    key: "reference-main", name: inputOne, mediaTypes: [inputOne.includes("视频") ? "video" : "image"], resourceKind: "asset", minCount: 1, maxCount: 4, required: true,
    coverResourceId: sampleResourceId, sampleResourceId,
  }];
  if (inputTwo) slots.push({
    key: "reference-support", name: inputTwo, mediaTypes: [inputTwo.includes("视频") ? "video" : "image"], resourceKind: "asset", minCount: 0, maxCount: 4, required: false,
    coverResourceId: sampleResourceId, sampleResourceId,
  });
  const imagePrompt = `以参考图1为主体外观与身份的唯一依据，${focus}。保持主体结构、颜色、比例、材质和可见细节稳定；参考图2仅用于其对应的场景/姿态/风格，不得覆盖主体特征。采用清晰的主体层级、可信透视、自然光影与真实接触关系。画面不生成文字、价格、水印、虚构品牌或未提供的产品信息；输出干净、可用于商业创作的电商视觉。`;
  const videoPrompt = `单镜头短片，${focus}。${inputOne}决定主体身份与首帧构图；若有第二参考，只用于对应动作/风格。按“起始状态→一个清晰动作→稳定结束状态”连续演完，镜头运动克制且明确，主体脸、服装、商品结构、道具手别、空间轴线与光源方向全程一致。动作幅度真实，背景不跳变，不新增人物/物件/文字，不发生形变、闪烁或瞬移；结尾停留约1秒，便于剪辑。`;
  const guideLines = [
    `准备：上传${inputOne}${inputTwo ? `；可补充${inputTwo}` : ""}。先选定主体/角色锁定信息，再填写本次${video ? "动作与机位" : "构图、光线和风格"}要求。`,
    `生成：${focus}。每次只改一个变量；涉及同一 SKU/角色/场景的多张图时，复用相同参考并把身份锚点原样带入。`,
    `验收：检查商品轮廓/颜色/包装文字/配件/比例/阴影真实性；不确定的规格、卖点和文字留空交给后期核实。`,
  ];
  const imageExampleText = `Unsplash 风格参考照片（不是本工具生成结果）。素材源：${imageUrls[sampleKey] || imageUrls.product}；用于展示输入/构图方向，实际结果需以所选模型生成为准。`;
  const presets = video ? [
    { name: "标准单镜头", summary: "一个主体动作 + 一种机位运动 + 稳定尾帧", promptTemplate: videoPrompt, enabled: true, sortOrder: 0 },
    { name: "情绪强化", summary: "增强表演节奏与光线，不增加动作", promptTemplate: `${videoPrompt} 情绪方向：从克制开始，在动作完成时出现清楚但不过度的情绪变化；使用单一色温与柔和层次光，避免快速剪切。`, enabled: true, sortOrder: 1 },
    { name: "干净产品/连续性版", summary: "优先保真与稳定，降低背景运动", promptTemplate: `${videoPrompt} 保真优先：镜头固定或极慢推进，背景保持静止，主体占画面主要区域，所有标签/服装/道具细节清晰可核对。`, enabled: true, sortOrder: 2 },
  ] : [
    { name: "标准主视觉", summary: "主体保真，按核心用途生成", promptTemplate: imagePrompt, enabled: true, sortOrder: 0 },
    { name: "构图变化", summary: "锁定主体，只调整机位和留白", promptTemplate: `${imagePrompt} 构图变体：采用轻微三分法机位，将主体放在画面一侧，另一侧留出干净负空间；主体仍完整可辨，画面层次简洁。`, enabled: true, sortOrder: 1 },
    { name: "细节优先", summary: "适合材质、五金、表情与连续性检查", promptTemplate: `${imagePrompt} 细节版：镜头略近，优先表现真实纹理、边缘、手部/面部自然结构与接触阴影；不锐化出虚假纹理，不改变主体身份。`, enabled: true, sortOrder: 2 },
  ];
  const exampleDescription = key === "flower-motion-study"
    ? `${imageExampleText} 另附 MDN CC0 花卉运动样片，仅作动态参考，不是本工具生成结果。`
    : imageExampleText;
  const resultExample = {
    title: `${name}参考示例`,
    description: exampleDescription,
    imageResourceIds: [sampleResourceId],
    ...(key === "flower-motion-study" ? { videoResourceId: "360faf53e9d314f9f94eb69fb429ed5f" } : {}),
  };
  return {
    seedKey: `catalog-2026-10-${key}`,
    kind, categoryId, name,
    subtitle: focus.slice(0, 80),
    description: `${focus}。${video ? "适合图生视频/镜头预演，具体时长和画幅以所选模型能力为准。" : "适合先以参考图锁定主体，再按场景与版式生成；商品/角色细节需人工验收。"}`,
    iconResourceId: sampleResourceId,
    coverResourceId: sampleResourceId,
    sortOrder: 1000 + index * 10,
    enabled: true,
    capability: {
      supportedModes: [kind], searchKeywords: keywords, surfaces: ["workbench"],
      recommended: index < 12, recommendationOrder: index + 1, catalogSeedKey: `catalog-2026-10-${key}`,
      inputContract: { promptRequired: true, minTextReferences: 0, slots },
    },
    guide: {
      inputHint: `${inputOne}${inputTwo ? `；可选${inputTwo}` : ""}。${focus}`.slice(0, 500),
      lines: guideLines,
      resultExample,
      researchSources: [...sources.ecommerce, ...(video ? sources.video : [])],
      sampleDisclosure: "示例图片来自 Unsplash，已导入本平台资源；均为风格/输入参考，不宣称是模型生成输出。提示词为结合开源工作流与官方指南整理的可编辑模板。",
    },
    presets,
  };
});

const payload = {
  schemaVersion: 1,
  researchedOn: "2026-10-12",
  counts: { total: tools.length, image: tools.filter((tool) => tool.kind === "image").length, video: tools.filter((tool) => tool.kind === "video").length },
  sourceNotes: [
    "GitHub/ecommerce-skills：商品白底、上身、多角度、套图一致性与细节场景工作流。",
    "Runway Gen-4 与 Google Veo 官方提示指南：主体动作、场景、景别、镜头运动、光线/氛围与单镜头迭代。",
    "Reddit/ComfyUI 社区经验仅作为低权重补充；商品主图/品牌标签必须用实物图人工核验。",
  ],
  sources: [...new Set([...sources.ecommerce, ...sources.video])],
  sampleImageSources: Object.fromEntries(Object.entries(imageUrls).map(([key, url]) => [key, `${url}?auto=format&fit=crop&w=720&q=82`])),
  tools,
};

Deno.serve({
  hostname: "127.0.0.1",
  port: 4174,
  handler(request) {
    if (new URL(request.url).pathname !== "/catalog.json") return new Response("not found", { status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
    return Response.json(payload, { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" } });
  },
});
console.log(`Workbench seed ready at http://localhost:4174/catalog.json (${tools.length} entries)`);
