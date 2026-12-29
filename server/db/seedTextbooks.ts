import type { DatabaseSync } from 'node:sqlite';

export interface SeedChapter {
  code: string;
  title: string;
  sections: Array<{ code: string; title: string }>;
}

export interface SeedMajor {
  name: string;
  textbookTitle: string;
  textbookMeta: string;
  chapters: SeedChapter[];
}

export const INITIAL_MAJORS: SeedMajor[] = [
  {
    name: '中医药信息学',
    textbookTitle: '中医药信息学',
    textbookMeta: '崔蒙 主编，科学出版社',
    chapters: [
      {
        code: '第一章',
        title: '中医药信息学概论',
        sections: [
          { code: '第一节', title: '中医药信息学概述' },
          { code: '第二节', title: '中医药信息学研究对象与内容' },
          { code: '第三节', title: '中医药信息学研究进展' },
          { code: '第四节', title: '中医药信息学面临的挑战与机遇' },
        ],
      },
      {
        code: '第二章',
        title: '中医药信息标准化研究',
        sections: [
          { code: '第一节', title: '中医药信息标准化概述' },
          { code: '第二节', title: '中医药信息标准化的内容' },
          { code: '第三节', title: '中医药信息标准化的研究方法' },
          { code: '第四节', title: '国内外中医药信息标准化研究概况' },
        ],
      },
      {
        code: '第三章',
        title: '中医药文献学',
        sections: [
          { code: '第一节', title: '中医药文献学概述' },
          { code: '第二节', title: '中医药文献分类与检索' },
          { code: '第三节', title: '中医药古籍保护与利用' },
          { code: '第四节', title: '中医药特色图书馆建设' },
        ],
      },
      {
        code: '第四章',
        title: '中医药数据挖掘与知识发现',
        sections: [
          { code: '第一节', title: '中医药数据与数据库' },
          { code: '第二节', title: '数据挖掘的概述' },
          { code: '第三节', title: '数据挖掘方法在中医药研究中的应用' },
          { code: '第四节', title: '中医药信息学中的知识发现' },
        ],
      },
      {
        code: '第五章',
        title: '中医药信息获取技术与方法',
        sections: [
          { code: '第一节', title: '信息获取方法与技术' },
          { code: '第二节', title: '中医信息获取设备与系统' },
          { code: '第三节', title: '中医信息获取技术的应用与思考' },
        ],
      },
      {
        code: '第六章',
        title: '中医临床信息学',
        sections: [
          { code: '第一节', title: '中医临床信息学概述' },
          { code: '第二节', title: '中医临床信息化体系' },
          { code: '第三节', title: '中医电子病历系统' },
          { code: '第四节', title: '中医临床信息系统' },
          { code: '第五节', title: '中医医院信息系统' },
          { code: '第六节', title: '中医临床信息化发展趋势与挑战' },
        ],
      },
      {
        code: '第七章',
        title: '生物信息学在中医药研究中的应用',
        sections: [
          { code: '第一节', title: '生物信息学概述' },
          { code: '第二节', title: '生物信息学资源' },
          { code: '第三节', title: '生物信息学方法与技术' },
          { code: '第四节', title: '中医药研究中的生物信息学应用' },
          { code: '第五节', title: '中医药研究中的生物信息学分析流程' },
          { code: '第六节', title: '中医药研究中的生物信息学研究展望' },
        ],
      },
      {
        code: '第八章',
        title: '中医药情报学',
        sections: [
          { code: '第一节', title: '中医药情报学概述' },
          { code: '第二节', title: '中医药情报学方法' },
          { code: '第三节', title: '中医药战略情报研究' },
          { code: '第四节', title: '中医药竞争情报' },
          { code: '第五节', title: '循证医学研究' },
          { code: '第六节', title: '科技查新' },
          { code: '第七节', title: '中医药统计数据应用' },
          { code: '第八节', title: '中医药文献计量学' },
        ],
      },
    ],
  },
  {
    name: '中医药人工智能',
    textbookTitle: '人工智能与中医信息技术导论',
    textbookMeta: '唐文超 主编，杨华元 主审，中国中医药出版社（ISBN 978-7-5132-8433-2）',
    chapters: [
      {
        code: '第一章',
        title: '人工智能技术基础理论',
        sections: [
          { code: '第一节', title: '人工智能概述' },
          { code: '第二节', title: '人工智能技术与应用' },
          { code: '第三节', title: '人工智能的发展趋势' },
        ],
      },
      {
        code: '第二章',
        title: '人工智能在中医药领域的应用',
        sections: [
          { code: '第一节', title: '中医药领域人工智能分析与应用现状' },
          { code: '第二节', title: '人工智能在中医药领域应用的优势' },
          { code: '第三节', title: '人工智能在中医药领域应用过程中面临的问题与前景展望' },
        ],
      },
      {
        code: '第三章',
        title: '中医智能诊断',
        sections: [
          { code: '第一节', title: '脉诊' },
          { code: '第二节', title: '舌诊' },
          { code: '第三节', title: '色诊' },
          { code: '第四节', title: '问诊' },
        ],
      },
      {
        code: '第四章',
        title: '中医专家经验分析',
        sections: [
          { code: '第一节', title: '机器学习促进名医经验的传承' },
          { code: '第二节', title: '中医专家经验分析常用的机器学习算法' },
          { code: '第三节', title: '中医药数据挖掘常用的平台和软件' },
          { code: '第四节', title: '中医名家经验数据挖掘案例' },
          { code: '第五节', title: '中医专家经验数据挖掘的问题和未来趋势' },
        ],
      },
      {
        code: '第五章',
        title: '中医文献数据分析',
        sections: [
          { code: '第一节', title: '中医文献数据概述' },
          { code: '第二节', title: '中医文献的数据库化存储与应用' },
          { code: '第三节', title: '中医文献数据分析技术' },
          { code: '第四节', title: '中医文献数据分析案例' },
        ],
      },
      {
        code: '第六章',
        title: '中医药循证-系统评价及智能分析',
        sections: [
          { code: '第一节', title: '中医药循证研究概述' },
          { code: '第二节', title: '中医药系统评价与 meta 分析的概念' },
          { code: '第三节', title: '中医药系统评价与 meta 分析方法' },
          { code: '第四节', title: '中医药循证-系统评价应用案例' },
          { code: '第五节', title: '人工智能与中医药循证-系统评价' },
        ],
      },
      {
        code: '第七章',
        title: '针灸推拿数据分析',
        sections: [
          { code: '第一节', title: '针灸推拿人工智能应用概况' },
          { code: '第二节', title: '腧穴智能定位' },
          { code: '第三节', title: '针灸疗效预测与适宜人群评价' },
          { code: '第四节', title: '基于机器学习与深度学习的针刺手法分类' },
        ],
      },
    ],
  },
  {
    name: '生物医药',
    textbookTitle: '',
    textbookMeta: '预留专业入口，可在章节管理中随时导入教材目录',
    chapters: [],
  },
];

export function seedInitialTextbooks(db: DatabaseSync): void {
  const existingMajors = db.prepare('SELECT COUNT(*) as cnt FROM majors').get() as { cnt: number };
  if (existingMajors.cnt > 0) {
    return;
  }

  const now = new Date().toISOString();
  const insertMajor = db.prepare(
    'INSERT INTO majors (name, textbook_title, textbook_meta, sort_order, created_at) VALUES (?, ?, ?, ?, ?)'
  );
  const insertChapter = db.prepare(
    'INSERT INTO chapters (major_id, parent_id, code, title, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );

  db.exec('BEGIN');
  try {
    INITIAL_MAJORS.forEach((major, majorIdx) => {
      const mRes = insertMajor.run(
        major.name,
        major.textbookTitle,
        major.textbookMeta,
        majorIdx + 1,
        now
      );
      const majorId = Number(mRes.lastInsertRowid);

      major.chapters.forEach((chapter, chapterIdx) => {
        const cRes = insertChapter.run(
          majorId,
          null,
          chapter.code,
          chapter.title,
          chapterIdx + 1,
          now
        );
        const chapterId = Number(cRes.lastInsertRowid);

        chapter.sections.forEach((section, sectionIdx) => {
          insertChapter.run(
            majorId,
            chapterId,
            section.code,
            section.title,
            sectionIdx + 1,
            now
          );
        });
      });
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
