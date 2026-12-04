// W0 one-off prototype: fictional sample papers for usability testing only. Not real literature.
// Same ids and page numbers in every language, so excerpts and cards survive a language switch.
window.W0_DATA = {
  'en-GB': {
    project: 'Did remote work make people more productive?',
    sources: [
      {
        id: 's1',
        title: 'Working from home and software developer output: a quasi-experiment',
        short: 'Chen & Li 2023',
        authors: 'Chen, Li (fictional)',
        year: 2023,
        pages: [
          { n: 1, paras: [
            'Abstract: We use a software company’s staggered move to working from home in 2021 to compare developers who moved early with those who moved later.',
            'After moving to home working, developers’ code commits rose by 8% on average, but code reviews took noticeably longer.',
          ] },
          { n: 3, paras: [
            'Method: the sample is 212 developers at one company, moved to home working in two waves by department, six months apart.',
            'Output is measured as merged commits per week; collaboration as the time from a commit to the first review reply.',
          ] },
          { n: 5, paras: [
            'Results: working from home raised individual commits by about 8%, with a larger effect for senior developers.',
            'At the same time, the first reply to a code review took 1.6 days longer on average, with cross-department reviews hit hardest.',
          ] },
          { n: 6, paras: [
            'Limitations: the sample comes from a single tech company, commit counts are not the same as quality, and it is unclear whether the findings generalise to other industries.',
          ] },
        ],
      },
      {
        id: 's2',
        title: 'Remote work and collaboration networks: evidence from a large firm',
        short: 'Martin et al. 2022',
        authors: 'Martin et al. (fictional)',
        year: 2022,
        pages: [
          { n: 2, paras: [
            'We analyse email, calendar and instant-messaging records of more than 60,000 employees before and after a firm-wide move to remote work.',
          ] },
          { n: 4, paras: [
            'After the move, contact with colleagues in other departments fell by about 25%, and collaboration networks became more siloed.',
            'Synchronous communication (meetings, calls) fell while asynchronous communication (email, messages) rose, and information moved between teams more slowly.',
          ] },
          { n: 7, paras: [
            'These changes may not affect individual output in the short term, but in the long run they may weaken the cross-team exchange that innovation relies on.',
          ] },
        ],
      },
      {
        id: 's3',
        title: 'Hybrid working, job satisfaction and intention to quit',
        short: 'Wang 2024',
        authors: 'Wang (fictional)',
        year: 2024,
        pages: [
          { n: 1, paras: [
            'We ran a randomised experiment with 1,400 employees: half could work from home two days a week, the other half came in as usual.',
          ] },
          { n: 3, paras: [
            'Employees who could work from home two days a week were more satisfied, quit a third less often, and showed no clear difference in performance ratings.',
          ] },
          { n: 5, paras: [
            'Note that satisfaction is self-reported and performance ratings come from line managers, which may be coloured by the manager’s view of home working.',
          ] },
        ],
      },
    ],
  },
  'zh-CN': {
    project: '远程办公是否提高了工作效率？',
    sources: [
      {
        id: 's1',
        title: '居家办公对软件开发者产出的影响：一项准实验研究',
        short: '陈与李 2023',
        authors: '陈某、李某（虚构）',
        year: 2023,
        pages: [
          { n: 1, paras: [
            '摘要：本研究利用一家软件公司在 2021 年分批推行居家办公的机会，比较了先居家与后居家两组开发者的产出变化。',
            '我们发现，居家办公后开发者的代码提交量平均提高了 8%，但代码评审的等待时间也明显变长。',
          ] },
          { n: 3, paras: [
            '方法：样本为同一公司的 212 名开发者，按部门分两批转为居家办公，两批之间间隔六个月。',
            '产出以每周合并的代码提交数衡量，协作以代码评审从提交到首次回复的时间衡量。',
          ] },
          { n: 5, paras: [
            '结果：居家办公使个人提交量提高约 8%，这一效应在资深开发者中更明显。',
            '与此同时，代码评审的首次回复时间平均延长了 1.6 天，跨部门评审受到的影响最大。',
          ] },
          { n: 6, paras: [
            '局限：样本只来自一家科技公司，提交数量不等于工作质量，结论能否推广到其他行业仍不清楚。',
          ] },
        ],
      },
      {
        id: 's2',
        title: '远程办公与协作网络：来自一家大型企业的证据',
        short: '马丁等 2022',
        authors: '马丁等（虚构）',
        year: 2022,
        pages: [
          { n: 2, paras: [
            '我们分析了一家大型企业 6 万多名员工在转为全员远程办公前后的邮件、日程与即时消息记录。',
          ] },
          { n: 4, paras: [
            '远程办公后，员工与其他部门同事的联系减少了约 25%，协作网络变得更加封闭。',
            '同步沟通（会议、通话）减少，异步沟通（邮件、消息）增加，信息在团队之间传递得更慢。',
          ] },
          { n: 7, paras: [
            '这些变化可能在短期内不影响个人产出，但长期可能削弱创新所依赖的跨团队交流。',
          ] },
        ],
      },
      {
        id: 's3',
        title: '混合办公对员工满意度与离职意向的影响',
        short: '王 2024',
        authors: '王某（虚构）',
        year: 2024,
        pages: [
          { n: 1, paras: [
            '本研究对 1,400 名员工进行了随机实验：一半员工每周可居家两天，另一半照常到岗。',
          ] },
          { n: 3, paras: [
            '可居家两天的员工工作满意度更高，离职率降低了三分之一，绩效评分没有明显差异。',
          ] },
          { n: 5, paras: [
            '需要注意的是，满意度来自员工自评，绩效评分由直属经理给出，可能受到经理对居家办公态度的影响。',
          ] },
        ],
      },
    ],
  },
};
