/**
 * 中文字典（i18n 真值 source of truth，02-ux-i18n-spec.md §2.3）。
 * key 结构：模块.语义（点分小驼峰），插值占位符 {paramName}。
 *
 * ── e2e 冻结值清单（❄ 逐字节不可改，改动必须同步 e2e 并评审，02 规范 §4.3）──
 *   projects.create='新建项目'  projects.confirmCreate='创建'  projects.nameLabel='项目名称'
 *   projects.pickerAria='项目选择器'  images.pick='选择图像'  common.close='关闭'
 *   sidebar.nav.pipeline='工具流画布'  pipeline.emptyTitle='画布为空'
 *   pipeline.emptyCanvasHint='画布为空，请先添加工具块'  pipeline.resultStrip='结果预览'
 *   pipeline.clearCanvas='清空画布'  pipeline.runAll='运行整条流水线'
 *   pipeline.state.*='待运行/运行中/完成/失败/已取消'
 *   tools.*.name=8 个工具名（'阈值分割' 等）  projects.empty='暂无项目'
 *   projects.notSelected='请先选择或创建项目'  annotate.tool.rect='矩形标注'
 *   annotate.deleteAria='删除标注 {label}'  projects.deleteAria='删除项目 {name}'
 *   common.delete='删除'
 * ─────────────────────────────────────────────────────────────────────────
 */
export const zhCN = {
  common: {
    appName: 'VisionStudio 视觉工作台',
    cancel: '取消',
    confirm: '确定',
    create: '创建',
    delete: '删除', // ❄ e2e：删除按钮
    close: '关闭', // ❄ e2e：灯箱/预览关闭按钮
    rename: '重命名',
    save: '保存',
    on: '已开启',
    off: '已关闭',
    parameters: '参数',
    nodesCount: '节点 {count} 个',
    doneCount: '已完成 {count}',
    totalTools: '共 {count} 个工具块',
    unknownTool: '未知工具块',
    networkOffline: '网络连接已断开，部分功能不可用',
    networkOnline: '网络连接已恢复',
    storageUnavailable: '本地存储不可用，请检查浏览器设置（如隐私模式）',
    storageQuota: '浏览器存储空间不足，请删除部分项目或图片后重试',
    unknownError: '发生未知错误，请重试',
    operationCancelled: '操作已取消',
  },

  projects: {
    create: '新建项目', // ❄ e2e helpers.createProject
    confirmCreate: '创建', // ❄ e2e helpers.createProject
    nameLabel: '项目名称', // ❄ e2e getByLabel
    namePlaceholder: '如：产线缺陷检测',
    nameHint: '项目将保存在浏览器本地（IndexedDB），包含图像、工具流画布、模型与标注。',
    nameEmpty: '项目名称不能为空',
    created: '项目已创建',
    deleted: '项目已删除',
    renamed: '项目已重命名',
    notSelected: '请先选择或创建项目', // ❄ e2e
    empty: '暂无项目', // ❄ e2e
    emptyHint: '创建第一个项目开始工作；项目数据保存在浏览器本地，不会上传服务器。',
    pageTitle: '项目管理',
    pickerAria: '项目选择器', // ❄ e2e helpers.projectPicker
    pickerEmpty: '未选择项目',
    switchProject: '切换项目',
    currentBadge: '当前',
    statImages: '图像',
    statNodes: '节点',
    statAnnotations: '标注',
    statModels: '模型',
    updatedAt: '更新于 {time}',
    renameConfirm: '确认重命名',
    deleteTooltip: '删除项目',
    deleteAria: '删除项目 {name}', // ❄ e2e
    renameAria: '重命名项目 {name}', // ❄ e2e
    deleteConfirm: '确定删除项目「{name}」吗？其图像、标注与模型将一并删除，此操作不可恢复。',
  },

  images: {
    pick: '选择图像', // ❄ e2e helpers.uploadImage
    pickDirectory: '导入整个文件夹',
    dropHint: '拖拽图像到此，或点击下方按钮选择（支持 JPG / PNG / BMP / WebP，单图 ≤ 50MB）',
    pageTitle: '图像源',
    emptyTitle: '暂无图像',
    emptyHint: '上传第一张图像开始工作；图像将在浏览器本地保存，不会上传服务器。',
    uploadProgress: '导入进度 {done}/{total}',
    uploadFailedCount: '（失败 {count}）',
    uploaded: '图像已入库',
    deleted: '图像已删除',
    importing: '正在导入图像…',
    importSummary: '成功 {ok} 张 / 失败 {failed} 张',
    importItemFailed: '「{fileName}」导入失败：{reason}',
    noImageSelected: '请先在「图像源」中选择一张图像',
    deleteImage: '删除图像',
    deleteConfirm: '确定删除该图像吗？其标注将一并删除。',
    prev: '上一张',
    next: '下一张',
    loading: '加载中…',
    fsTypeDescription: '图像文件',
  },

  sources: {
    pageTitle: '图像源管理',
    listTitle: '图像源列表',
    new: '新建图像源',
    create: '创建图像源',
    rename: '重命名图像源',
    delete: '删除图像源',
    nameLabel: '图像源名称',
    namePlaceholder: '如：A 线相机',
    nameEmpty: '图像源名称不能为空',
    deleteConfirm: '删除图像源「{name}」将同时删除其中 {count} 张图片及标注，此操作不可恢复。',
    created: '图像源已创建',
    renamed: '图像源已重命名',
    deleted: '图像源已删除',
    defaultBadge: '默认',
    kindFolder: '文件夹',
    kindGallery: '图集',
    kindCamera: '摄像头',
    emptyTitle: '暂无图像源',
    emptyHint: '新建图像源后可按来源组织图片',
    sourceImagesEmpty: '该图像源暂无图片',
    count: '{count} 张图片',
    selectAria: '选择图像源',
    nameAria: '图像源名称',
    defaultNotDeletable: '默认图像源不可删除',
  },

  pipeline: {
    runAll: '运行整条流水线', // ❄ e2e
    runNode: '运行选中节点',
    runNodeTooltip: '运行「{title}」',
    cancel: '取消',
    clearCanvas: '清空画布', // ❄ e2e
    previewSelected: '预览选中节点',
    running: '工具流运行中…',
    done: '工具流运行完成',
    cancelled: '运行已取消',
    interrupted: '工具流运行中断，请查看节点错误信息',
    needImage: '运行前请先选择输入图像',
    runInputSourceAria: '运行输入图像源',
    runInputImageAria: '运行输入图像',
    goToSources: '前往图像源',
    noSourcesHint: '请先创建图像源并上传图片',
    noImagesInSource: '所选图像源暂无图片',
    emptyCanvasHint: '画布为空，请先添加工具块', // ❄ e2e
    saved: '画布结构已保存',
    hasCycle: '工具流中存在循环连接，请检查连线',
    nodeRunning: '正在运行「{title}」…',
    nodeDone: '「{title}」运行完成',
    cleared: '画布已清空',
    clearConfirmTitle: '清空画布',
    clearConfirmContent: '将删除画布上的全部工具块与连线，此操作不可恢复。',
    clearConfirmButton: '清空',
    emptyTitle: '画布为空', // ❄ e2e
    emptyDescription: '从左侧工具面板点击或拖入工具块开始搭建流水线',
    noNodeSelected: '未选中节点',
    noNodeSelectedDescription: '在画布中点击一个工具块，即可在此调整其参数',
    toolNotRegistered: '该工具块未注册，无法编辑参数',
    noModelAvailable: '当前项目暂无可用模型，请上传本机 .onnx 模型文件后在此绑定',
    modelUpload: '上传 .onnx 模型',
    modelUploading: '正在上传模型…',
    modelUploadHint: '选择本机 .onnx 文件上传到当前项目（≤500MB），上传后自动绑定到本节点',
    modelInvalidExt: '仅支持 .onnx 模型文件',
    modelInvalidSize: '模型文件超出 500MB 限制',
    modelSaved: '模型已入库',
    modelDeleted: '模型已删除',
    builtinSection: '内置模型（点击下载并绑定）',
    builtinHint: '内置模型来自 Hugging Face，下载后缓存在浏览器中，跨会话可直接加载',
    builtinDownloaded: '已下载',
    builtinNotDownloaded: '未下载·点击下载',
    builtinDownloading: '下载中 {percent}%',
    builtinDownloadFailed: '「{name}」下载失败：{reason}',
    builtinBound: '内置模型已绑定，输入尺寸与类别已自动设置',
    modelStale: '所选模型已不存在，请重新选择',
    localSection: '本项目上传的模型',
    noPreview: '该节点暂无预览图',
    previewDefaultTitle: '节点预览',
    selectNodeHint: '请先在画布中选中一个节点',
    modelUnbound: '未绑定模型',
    selectProjectHint: '请先在「项目管理」中创建或选择一个项目，再回到工具流画布',
    resultStrip: '结果预览', // ❄ e2e
    overlayReferenceMissing: '无法定位叠加层坐标（本次运行的输入图像已不可用）',
    tableOutput: '表格输出（{count} 行）',
    state: {
      idle: '待运行', // ❄ e2e
      running: '运行中', // ❄ e2e
      ok: '完成', // ❄ e2e
      error: '失败', // ❄ e2e
      cancelled: '已取消', // ❄ e2e
    },
    port: {
      in: '图像',
      tmpl: '模板',
      out: '输出',
    },
    /* —— v1.4 引脚扩展（不占用上方 ❄ 冻结清单） —— */
    portType: {
      image: '图像',
      number: '数值',
      text: '文本',
      table: '表格',
      rects: '矩形框',
      mask: '掩码',
      any: '任意',
    },
    portDirection: {
      in: '输入',
      out: '输出',
    },
    portLabel: {
      count: '数量',
      table: '表格',
      rects: '矩形框',
      masks: '掩码',
      text: '摘要',
    },
    portValueCount: '{count} 项',
    builtinPortsTitle: '工具自带引脚',
    customPortsTitle: '自定义引脚',
    customPortsHint: '追加输入/输出引脚；连线按数据类型校验，通配引脚可与任意类型相连',
    portNameAria: '引脚名称',
    portDirectionAria: '引脚方向',
    portTypeAria: '引脚类型',
    addPort: '添加引脚',
    deletePort: '删除引脚',
    portNameRequired: '请输入引脚名称',
    portNameDuplicate: '该引脚名称已存在',
    /* —— v1.4.1 引脚值绑定参数（不占用上方 ❄ 冻结清单） —— */
    bindParamLabel: '绑定参数',
    bindParamNone: '不绑定',
    bindParamAria: '绑定参数', // e2e getByLabel
    bindParamBoundPrefix: '已绑定：',
    previewTooltip: '点击放大预览',
    previewAlt: '{title} 预览',
    paletteTitle: '工具块',
    paletteHint: '拖拽到画布，或点击添加到画布中央',
    paletteEmpty: '暂无可用工具块',
    addLabelRow: '添加标签',
    deleteLabelRow: '删除标签项',
    labelPlaceholder: '类别 {index}',
    /* —— v1.5 子图（新增分组，不占用上方 ❄ 冻结清单） —— */
    subgraph: {
      title: '子图',
      mainTab: '主图',
      editing: '子图编辑中',
      create: '新建子图',
      defaultTitle: '子图 {index}',
      created: '子图「{title}」已创建',
      nodeCount: '{count} 个节点',
      enterTooltip: '进入子图编辑（双击卡片同样生效）',
      anchorHint: '双击进入子图编辑',
      paletteCreate: '新建子图',
      paletteHint: '创建独立子图并进入其 Tab 页编辑；运行时子图自动展开执行',
      layerEmptyTitle: '子图为空',
      layerEmptyDescription: '从左侧工具面板点击或拖入工具块搭建这个子图',
      crossLayer: '不能连接不同图层的节点',
      rename: '重命名子图',
      renameAria: '重命名子图',
      renamePromptLabel: '子图名称',
      renamed: '子图已重命名',
      expandTooltip: '展开预览',
      collapseTooltip: '收起预览',
      childrenEmpty: '子图为空',
    },
    /* —— 播放器式批量运行（gallery 功能新增，不占用上方 ❄ 冻结清单） —— */
    gallery: {
      stripTitle: '图像播放器',
      stripEmpty: '当前图像源暂无图片',
      progress: '{current} / {total}',
      firstAria: '运行到第一张',
      lastAria: '运行到最后一张',
      prevAria: '上一张',
      nextAria: '下一张',
      playAria: '运行当前图像',
      pauseAria: '暂停批量运行',
      resumeAria: '继续批量运行',
      stopAria: '停止批量运行',
      loopAria: '连续运行',
      cellAria: '运行图像 {name}',
      cellDoneAria: '运行图像 {name}（已完成）',
      cellRunningAria: '运行图像 {name}（运行中）',
      runningTip: '批量运行中',
      pausedTip: '批量运行已暂停',
    },
  },

  annotate: {
    saved: '标注已保存',
    deleted: '标注已删除',
    exported: '标注已导出',
    minPoints: '多边形至少需要 3 个顶点',
    emptyExport: '当前项目暂无标注，请先完成标注后再导出',
    minDrag: '拖动距离过小，已忽略（视为点击）',
    exportConfirmTitle: '导出确认',
    exportAnyway: '仍要导出',
    cocoPlaceholder: 'COCO 格式导出将在后续版本开放，当前请使用 JSON 导出',
    cocoButton: '导出 COCO（即将开放）',
    exportJson: '导出 JSON',
    decodeFailed: '图像解码失败，无法标注',
    listEmpty: '暂无标注，请选择左侧工具开始绘制',
    listTitle: '标注列表（{count}）',
    labelsLine: '类别：{labels}',
    drawTools: '绘制工具',
    tool: {
      select: '选择 / 移动', // ❄ e2e 语义（select 项）
      rect: '矩形标注', // ❄ e2e
      polygon: '多边形标注',
    },
    categories: '标注类别',
    drawWithLabel: '以「{label}」绘制',
    polygonHint: '多边形：单击落点，双击结束',
    vertices: '{count} 个顶点',
    deleteAria: '删除标注 {label}', // ❄ e2e
    deleteTooltip: '删除',
    deleteConfirm: '确定删除该标注吗？',
    modelDeleteConfirm: '确定删除该模型吗？绑定的节点将失效。',
    noProjectHint: '请先在「项目管理」中创建或选择一个项目',
    noImagesHint: '请先在「图像源」页面导入图像，再返回本页标注',
    unnamedProject: '未命名项目',
  },

  engine: {
    cvLoading: '视觉库加载中',
    cvReady: '视觉库就绪',
    cvFailed: '视觉库加载失败',
    cvIdle: '视觉库未加载',
    ortWebgpu: '推理：WebGPU',
    ortWasm: '推理：WASM',
    cvRuntimeLoading: '正在加载 OpenCV 运行时…',
    cvRuntimeReady: 'OpenCV 运行时就绪',
    cvRuntimeFailed: 'OpenCV 加载失败，请检查网络后重试',
    ortBackendWebgpu: '推理后端：WebGPU',
    ortBackendWasm: '推理后端：WASM（WebGPU 不可用，已自动回退）',
  },

  settings: {
    language: '语言',
    theme: '主题',
  },

  appBar: {
    switchLanguage: '切换语言',
    toDark: '切换到深色模式',
    toLight: '切换到浅色模式',
  },

  sidebar: {
    nav: {
      projects: '项目管理',
      images: '图像源',
      pipeline: '工具流画布', // ❄ e2e getByRole link
      annotate: '标注工作台',
    },
  },

  tools: {
    category: {
      traditional: '传统算法',
      dl: '深度学习',
    },
    categoryHint: {
      traditional: '基于 OpenCV 的经典图像处理工具块',
      dl: '基于 ONNX Runtime 的深度学习推理工具块',
    },
    /* —— 平行字典（02 规范 §2.8）：与 domain/tools 注册表同构，键 = kind / fieldKey / optionValue。
     *    zh 值与 schema 中文完全一致（e2e getByText('阈值分割') 照常命中）；缺失项回退 schema 原文。 —— */
    threshold: {
      name: '阈值分割',
      desc: '固定/Otsu/自适应阈值二值化，支持前景黑白反转。',
      params: {
        method: {
          label: '阈值方法',
          options: { fixed: '固定阈值', otsu: 'Otsu 自动阈值', adaptive_mean: '自适应（均值）', adaptive_gauss: '自适应（高斯）' },
        },
        value: { label: '阈值', help: '仅固定阈值方法生效' },
        blockSize: { label: '邻域窗口', help: '自适应方法生效，奇数' },
        c: { label: '常数 C', help: '自适应方法生效，从均值/加权均值减去' },
        invert: { label: '黑白反转' },
      },
    },
    canny: {
      name: '边缘检测',
      desc: 'Canny 边缘检测，输出二值边缘图，可调双阈值与 Sobel 核尺寸。',
      params: {
        low: { label: '低阈值' },
        high: { label: '高阈值' },
        aperture: {
          label: 'Sobel 核尺寸',
          options: { 3: '3×3', 5: '5×5', 7: '7×7' },
        },
        l2: { label: 'L2 梯度', help: '开启后梯度幅值用 L2 范数（更精确，稍慢）' },
      },
    },
    morphology: {
      name: '形态学操作',
      desc: '腐蚀/膨胀/开闭/梯度/顶帽/黑帽，矩形核，可调迭代次数。',
      params: {
        op: {
          label: '操作',
          options: { erode: '腐蚀', dilate: '膨胀', open: '开运算', close: '闭运算', gradient: '梯度', tophat: '顶帽', blackhat: '黑帽' },
        },
        kernelW: { label: '核宽', help: '奇数' },
        kernelH: { label: '核高', help: '奇数' },
        iterations: { label: '迭代次数' },
      },
    },
    filter: {
      name: '平滑滤波',
      desc: '高斯/中值/均值/双边滤波，用于降噪或保边平滑。',
      params: {
        method: {
          label: '滤波方法',
          options: { gaussian: '高斯滤波', median: '中值滤波', box: '均值滤波', bilateral: '双边滤波' },
        },
        ksize: { label: '核尺寸', help: '奇数；双边滤波时为邻域直径' },
        sigma: { label: 'Sigma', help: '高斯=σX/σY；双边=颜色σ' },
        sigmaSpace: { label: '空间 Sigma', help: '仅双边滤波生效' },
      },
    },
    templateMatch: {
      name: '模板匹配',
      desc: '在主图中滑动匹配模板，按阈值标注命中矩形，支持六种匹配度量。',
      params: {
        method: {
          label: '匹配方法',
          options: { sqdiff: '平方差（越大越差）', sqdiff_normed: '归一化平方差', ccorr: '相关匹配', ccorr_normed: '归一化相关匹配', ccoeff: '相关系数', ccoeff_normed: '归一化相关系数' },
        },
        threshold: { label: '命中阈值' },
      },
    },
    contour: {
      name: '轮廓分析',
      desc: '提取二值/灰度图轮廓，输出面积/周长/包围盒/质心表格与叠加轮廓图。',
      params: {
        mode: {
          label: '轮廓模式',
          options: { external: '仅外轮廓', list: '全部轮廓' },
        },
        minArea: { label: '最小面积', help: '小于该面积的轮廓被过滤' },
        drawContours: { label: '绘制轮廓' },
      },
    },
    onnxDetect: {
      name: '目标检测（ONNX）',
      desc: '加载 ONNX 检测模型，输出目标框与置信度，支持 YOLO 系输出布局。',
      params: {
        model: { label: '模型', help: '选择内置检测模型（点击自动下载）或本项目的 .onnx 模型，也可上传本地文件' },
        inputWidth: { label: '输入宽度', help: '模型输入张量宽度（像素）' },
        inputHeight: { label: '输入高度', help: '模型输入张量高度（像素）' },
        confThreshold: { label: '置信度阈值', help: '低于该分数的检测框将被过滤' },
        iouThreshold: { label: 'NMS IoU', help: '非极大值抑制的交并比阈值' },
        classLabels: { label: '类别标签', help: '可选，按模型输出顺序填写类别名；缺省按索引生成 class_N' },
      },
    },
    onnxSegment: {
      name: '实例分割（ONNX）',
      desc: '加载 ONNX 分割模型（YOLOv8-seg），输出逐实例掩码与置信度。',
      params: {
        model: { label: '模型', help: '选择内置分割模型（点击自动下载）或本项目的 .onnx 模型，也可上传本地文件' },
        inputWidth: { label: '输入宽度', help: '模型输入张量宽度（像素）' },
        inputHeight: { label: '输入高度', help: '模型输入张量高度（像素）' },
        confThreshold: { label: '置信度阈值', help: '低于该分数的实例将被过滤' },
        iouThreshold: { label: 'NMS IoU', help: '非极大值抑制的交并比阈值' },
        classLabels: { label: '类别标签', help: '可选，按模型输出顺序填写类别名；缺省按索引生成 class_N' },
      },
    },
  },

  /* —— 存储统一化（T05 新增；不改上方 ❄ 冻结清单与冻结可访问名） —— */
  storage: {
    degraded: {
      otherTab: '另一个标签页正在使用图像库，已切换为本地降级存储（本标签仅降级区可读写）',
      limitedFilter: '高速元数据服务不可用，图像组合筛选能力受限',
      opfsUnavailable: '浏览器高速存储不可用，已切换为本地降级存储',
    },
    reconcile: {
      invalid: '发现 {count} 张失效图像记录，可在顶部提示中手动删除',
    },
    migration: {
      done: '历史数据迁移已完成',
    },
    banner: {
      title: '存储空间提示',
      // aria-label 固定为「存储空间状态」（T05 新值，不占用冻结可访问名）
      ariaLabel: '存储空间状态',
      migration: '正在迁移历史数据：{phase} {done}/{total}',
      invalidCount: '发现 {count} 张失效图像',
      deleteInvalid: '删除失效图像',
      // 刻意不同于 common.close='关闭'，避免抢占灯箱/预览的冻结可访问名
      close: '关闭存储提示',
    },
  },
} as const;
