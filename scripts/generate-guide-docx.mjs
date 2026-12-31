import fs from 'node:fs';
import path from 'node:path';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  ShadingType,
  TextRun,
} from 'docx';

const H1 = (text) =>
  new Paragraph({
    spacing: { before: 200, after: 80 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '0071E3' } },
    children: [new TextRun({ text, font: '微软雅黑', size: 24, bold: true, color: '1D1D1F' })],
  });

const Bullet = (lead, body) =>
  new Paragraph({
    spacing: { after: 70, line: 320 },
    indent: { left: 260, hanging: 180 },
    children: [
      new TextRun({ text: '•  ', font: '微软雅黑', size: 20, bold: true, color: '0071E3' }),
      new TextRun({ text: lead, font: '微软雅黑', size: 20, bold: true, color: '1D1D1F' }),
      new TextRun({ text: body, font: '微软雅黑', size: 20, color: '333333' }),
    ],
  });

const Note = (text) =>
  new Paragraph({
    spacing: { before: 60, after: 100, line: 300 },
    shading: { type: ShadingType.CLEAR, fill: 'F5F5F7' },
    indent: { left: 160, right: 160 },
    children: [new TextRun({ text, font: '微软雅黑', size: 19, color: '555555' })],
  });

const doc = new Document({
  sections: [
    {
      properties: {
        page: { margin: { top: 900, bottom: 900, left: 1050, right: 1050 } },
      },
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 60 },
          children: [
            new TextRun({
              text: '智能医学学院 · 题库与组卷系统（极简使用说明）',
              font: '微软雅黑',
              size: 30,
              bold: true,
              color: '1D1D1F',
            }),
          ],
        }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { after: 160 },
          children: [
            new TextRun({
              text: '版本：v1.3.0　｜　适用系统：Windows 10/11、macOS（仅 Apple M 系列芯片，不再兼容 Intel Mac）',
              font: '微软雅黑',
              size: 18,
              color: '6E6E73',
            }),
          ],
        }),

        H1('一、管理员怎么用（3 步）'),
        Bullet(
          '1. 启动登录：',
          '双击软件保持「管理员主机（本机）」模式。默认账号 admin，初始密码 Admin@123456（登录后建议点左下角钥匙改密）。弹出防火墙提示时请点「允许」。'
        ),
        Bullet(
          '2. 分配权限与连接管控：',
          '进「教师权限」建账号并勾选分配负责章节，将左下角局域网地址发给老师；随时可点「踢下线」或「关闭连接」断开全部教师。需维护教材章节时点右上角「自定义教材与章节」。'
        ),
        Bullet(
          '3. 看覆盖 & 出 AB 卷：',
          '「覆盖概览」一眼看各章/节题数及未覆盖空白章；「组卷中心」选专业与 A/B 卷，自由设难度比例（可单独设 B 卷比例），生成草稿支持单题「换一题」，确认后点「定稿归档」再一键导出 Word 和 PDF（含试题卷与参考答案）。'
        ),

        H1('二、出题教师怎么用（3 步）'),
        Bullet(
          '1. 连接登录：',
          '打开绿色便携版，选「连接局域网主机（教师）」，填一次管理员局域网地址并用自己的账号登录。（免安装备选：直接用电脑浏览器打开管理员局域网网址也可直接录题）'
        ),
        Bullet(
          '2. 录入题目：',
          '仅显示授权章节，章节下方可填教材页码/出处备注；单题支持截图粘贴、$公式$ 预览与实时查重提醒；Excel 批量导入自动检测重复及相似题并支持一键跳过。'
        ),
        Bullet(
          '3. 我的题目：',
          '仅可见并管理您自己上传的题；已被正式试卷采用的题会自动锁定防误删。'
        ),

        H1('三、Mac 绿色便携版怎么打开（2 步，仅限 Apple M 系列芯片）'),
        Bullet(
          '1. 解压运行包：',
          '解压「Mac苹果芯片M系列便携版」压缩包（自 v1.3.0 起不再兼容 Intel 芯片 Mac）。'
        ),
        Bullet(
          '2. 首次启动：',
          '右键点击解压目录中的「首次打开请点我.command」→ 选「打开」（自动解除系统拦截并启动）；以后直接双击「学院题库与组卷系统.app」即可。'
        ),
        Note('提示：Mac 教师如果只是连 Windows 主机出题，直接用 Safari / Chrome 打开管理员发的局域网地址最省事，无需解压软件。'),

        H1('四、常见问题'),
        Bullet('连不上主机：', '确认双方在同一校园网/局域网，且管理员端已打开并放行防火墙。'),
        Bullet(
          '数据备份与恢复：',
          '左下角点「备份」一键保存完整数据 ZIP；「设置」里支持「从备份恢复数据」一键还原（恢复前会自动留安全副本）。便携版数据存本机系统目录，换电脑用备份/恢复迁移。'
        ),
        Bullet('3 年防重规则：', '只有点击「定稿归档」的试卷才计入 3 年防重；草稿试抽与换题不消耗冷却期。'),
      ],
    },
  ],
});

const outPath = path.resolve(process.cwd(), 'release', '使用说明.docx');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
const buf = await Packer.toBuffer(doc);
fs.writeFileSync(outPath, buf);
console.log('Generated:', outPath, buf.length, 'bytes');
