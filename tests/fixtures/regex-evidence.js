// Entries are [text, optional fragment that must stay inside the highlight].
// A negative is specific to one label. Null results can still be direct findings.
module.exports = {
  result: {
    include: [
      ['We found no difference between groups.', 'no difference'],
      ['We did not observe a statistically significant difference in survival.', 'not observe'],
      ['There were no significant differences between arms.', 'no significant differences'],
      ['The two groups did not differ significantly.', 'did not differ'],
      ['X was not associated with Y.', 'not associated'],
      ['We found that X was not significantly associated with Y.', 'not significantly associated'],
      ['There was no evidence of an association between exposure and outcome.', 'no evidence'],
      ['我们发现两组之间没有差异。', '没有差异'],
      ['组间差异无统计学意义。', '无统计学意义'],
      ['我们发现 X 与 Y 相关，但无法确定因果方向。', '相关'],
      ['未观察到明显的组间差异。', '未观察到'],
      ['Treatment reduced the response by 23%.'],
      ['No statistically significant between-group differences were detected.'],
      ['We found no evidence of benefit.'],
      ['Group A did not differ from group B.', 'did not differ'],
      ['No association was observed between baseline exposure and survival.'],
      ['There was no significant change in activity.'],
      ['未发现两组间存在显著差异。', '未发现'],
      ['两组差异不显著。', '不显著'],
      ['结果显示两组间无显著性差异。'],
      ['未发现X与Y之间存在相关性。', '未发现'],
      ['We found no articles for inclusion.', 'no articles for inclusion']
    ],
    exclude: [
      'We will test whether there was no difference between groups.',
      'Previous studies found no difference between groups.',
      'Our findings warrant further investigation.',
      'We founded a research consortium.',
      'A difference was assumed for the sample size calculation.',
      '我们拟比较两组之间是否存在差异。',
      'Assuming no difference between treatments, we set the margin at 5%.',
      'We hypothesized no difference between groups.',
      'The null hypothesis of no difference was rejected.',
      'We tested for no difference between groups.',
      'Earlier work reported that treatment reduced symptoms.',
      'We report the study protocol.'
    ]
  },
  method: {
    include: [['We quantified signal intensity using imaging.'], ['我们采用问卷评估睡眠质量。']],
    exclude: [
      'We performed no further tests.', 'We will quantify the signal.', 'We used to study this question.',
      'No rescue experiment was performed.'
    ]
  },
  scientific_question: {
    include: [['We investigated whether the effect varies with age.'], ['本研究探讨两组的差异。']],
    exclude: ['In future work, we will ask whether age matters.', 'Previous studies asked whether age matters.']
  },
  limitation: {
    include: [['The small sample size limits generalizability.'], ['本研究的局限性在于随访时间较短。']],
    exclude: ['The sample size was 67.']
  },
  necessity_evidence: {
    include: [
      ['Signal X was required for the response.'],
      ['Blocking X abolished the response to stimulation.'],
      ['The signal change after stimulus A disappeared when pathway X was blocked.'],
      ['The effect was lost after inhibition of X.'],
      ['阻断通路后，原有的效应消失。'],
      ['The response was abolished by receptor blockade.'],
      ['Knockdown of X prevented the response.'],
      ['X was essential for the formation of stable memories.'],
      ['该效应在阻断X后消失。'],
      ['Loss of the receptor abolished the response.']
    ],
    exclude: [
      'Signal X was not required for the response.',
      'The signal was neither necessary nor sufficient for the response.',
      'X was no longer essential for development.',
      'Whether X is necessary for the response remains unclear.',
      'We asked whether X was required for the effect.',
      'Approval was required for access to these data.',
      'A larger sample is necessary for reliable estimates.',
      'Blocking X did not abolish the effect.',
      '阻断后原有效应并未消失。',
      'Knockdown of X did not prevent the response.',
      'These data do not show that X is required for recovery.',
      'It is unclear if the receptor is essential for survival.',
      'We tested if receptor activation was required for the response.',
      'The drug was required for the survival analysis.',
      'The study was necessary for the development of guidelines.'
    ]
  },
  sufficiency_evidence: {
    include: [
      ['Signal X alone was sufficient to trigger the response.'],
      ['Activation of X by itself induced the phenotype.'],
      ['Expression alone reduced the deficit without external stimulation.'],
      ['单独激活该通路即可诱发反应。'],
      ['Activation of X was sufficient to induce the response.'],
      ['A alone elicited the response.'],
      ['Expression of X alone was sufficient to reproduce the effect.'],
      ['仅激活X就能引起该效应。']
    ],
    exclude: [
      'A sample of 24 was sufficient to detect the prespecified effect.',
      'The study was sufficiently powered to detect a difference.',
      'The sample size alone was sufficient to detect an effect.',
      'A small p value is sufficient to reject the null hypothesis.',
      'Activation alone was not sufficient to elicit the response.',
      'We tested whether X alone was sufficient to trigger the response.',
      'The analysis was performed without the upstream stimulus.',
      '样本量足以检出差异。',
      'The data alone were sufficient to demonstrate the effect.',
      'We lack evidence that stimulation alone produced the response.',
      'These data do not imply that stimulation alone caused the change.',
      'The intervention alone had no effect.',
      'Signal X alone was sufficient to trigger neither effect.'
    ]
  },
  rescue_evidence: {
    include: [
      ['Re-expression of X fully rescued the phenotype.'],
      ['Reintroduction of the receptor restored normal function.'],
      ['The deficit was partially reversed by re-expression.'],
      ['重新表达该蛋白后，异常表型得到部分恢复。'],
      ['Restoring expression rescued the defect.'],
      ['We observed full rescue of the phenotype.'],
      ['The abnormality was completely rescued by gene replacement.'],
      ['Reintroduction restored the response to baseline.'],
      ['回补后异常表型恢复。']
    ],
    exclude: [
      'No rescue experiment was performed.',
      'We performed a rescue experiment, but the deficit persisted.',
      'The rescue experiment did not restore the response.',
      'Re-expression never rescued the phenotype.',
      'The phenotype was not rescued by re-expression.',
      'No rescue of the defect was observed.',
      'We will test whether re-expression restores the phenotype.',
      'We restored the database from a backup.',
      'The order of columns was reversed.',
      '尚未进行救援实验。', '重新表达后异常表型未恢复。',
      'Rescue of the phenotype was not observed.',
      'We asked if re-expression restored normal function.',
      'The proposed treatment would have restored normal function.',
      'Re-expression of the protein failed to rescue the defect.',
      'Re-expression of X neither rescued nor reversed the phenotype.',
      'A change in analysis reversed the effect estimate.',
      'Rescue experiments are needed to test whether the phenotype can be reversed.'
    ]
  },
  association_evidence: {
    include: [
      ['The score was negatively correlated with age.', 'negatively correlated'],
      ['X was independently associated with Y.'],
      ['X 和 Y 呈负相关。', '负相关'],
      ['X was not only associated with Y but also predicted Z.'],
      ['Higher scores were inversely related to risk.'],
      ['A strong association was observed between age and score.'],
      ['We observed a correlation between X and Y.'],
      ['A was negatively associated with B.'],
      ['A 与 B 存在显著负相关。']
    ],
    exclude: [
      'X was not associated with Y.', 'X was not significantly correlated with Y.',
      'There was no association between X and Y.', 'No statistically significant correlation between X and Y was found.',
      'We did not find a relationship between X and Y.',
      'Whether X is associated with Y is unknown.',
      'We tested the association between A and B.',
      '两项指标之间未见显著相关性。', 'X 与 Y 不相关。',
      'We found no evidence that X was associated with Y.',
      "X wasn't correlated with Y.",
      'X was unrelated to Y.',
      'X was neither strongly nor weakly correlated with Y.',
      'X failed to correlate with Y.',
      'X was not consistently linked to Y.',
      'A positive association between X and Y was not observed.',
      'It remains unclear if A is associated with B.',
      'We analyzed factors associated with risk.',
      'No significant association between the variables was observed.',
      '研究没有发现两者显著相关。',
      '未发现A与B呈正相关。'
    ]
  },
  effect_uncertainty: {
    include: [
      ['The adjusted odds ratio was 1.40 (95% CI 1.05–1.87).', '1.05–1.87'],
      ['HR = 0.76, 95% CI: 0.60 to 0.97.', '0.76'],
      ['The mean difference was −2.1 (95% CI −3.5 to −0.7).', '−2.1'],
      ['风险比为1.3，95%置信区间为1.1至1.6。', '1.1至1.6'],
      ['OR 1.34 (95% CI, 1.02–1.65).', '1.34'],
      ['The adjusted HR was 1.25.'],
      ['The 95% confidence interval ranged from 0.58 to 0.76.'],
      ['95% CI [−0.7, −0.1].'],
      ['OR = 1.32 (95% CI: 1.03–1.64).'],
      ['效应量为0.5，95% CI 0.2至0.8。']
    ],
    exclude: [
      'No confidence interval was reported.', 'Confidence intervals were not provided.',
      'The hazard ratio was not estimated.', 'We will report odds ratios and confidence intervals.',
      'The odds ratio was the planned effect measure.', 'The p value was 0.01.', '研究未报告置信区间。',
      'Resting HR 70 bpm was recorded.',
      'The hazard ratio could not be determined.',
      'We assumed an odds ratio of 1.8.',
      'A target HR of 0.80 was used for power calculations.',
      'No 95% confidence interval was available.',
      'The study had 80% power to detect an odds ratio of 1.50.'
    ]
  },
  design_control: {
    include: [['Animals were randomized and outcome assessors were blinded.'], ['本研究采用双盲随机对照设计。']],
    exclude: ['Participants were not randomized.', 'There was no placebo control.', 'No negative control was used.']
  },
  statistical_robustness: {
    include: [
      ['Results persisted across sensitivity analyses.'], ['敏感性分析结果一致。'],
      ['A prespecified sensitivity analysis found no difference.']
    ],
    exclude: [
      'We did not perform a sensitivity analysis.', 'No multiple testing correction was applied.',
      'A sensitivity analysis is planned.',
      'We plan to perform a sensitivity analysis.',
      'No sensitivity analyses were performed.',
      'A sensitivity analysis was not attempted.'
    ]
  },
  causal_effect: {
    include: [['The intervention led to a reduction in measured latency.']],
    exclude: ['The intervention never caused a reduction.', 'Treatment did not result in increased survival.', 'We asked whether treatment reduced mortality.']
  },
  mechanism_mediator: {
    include: [['Exposure altered X, which mediated the observed response.']],
    exclude: ['The effect does not depend on X.', 'The response was not mediated by X.']
  },
  cross_system_validation: {
    include: [['The effect was reproduced in two independent cohorts.']],
    exclude: ['We recruited an independent cohort.', 'The finding was not replicated in an independent cohort.']
  },
  replication_external_validation: {
    include: [['The classifier retained accuracy in an independent external cohort.']],
    exclude: ['The model was not externally validated in a separate hospital.', 'An external validation cohort is needed.']
  },
  review_scope_thesis: {
    include: [['We review the evidence for competing models of memory.']],
    exclude: ['In this article, we review recent advances in neuroscience.', 'We review the manuscript for errors.']
  },
  conflicting_evidence: {
    include: [
      ['One study reported an increase, whereas another study reported a decrease in the same outcome.'],
      ['A cohort found an association, but another cohort found no association.'],
      ['不同研究的结果并不一致。'],
      ['One study found an increase, but another found no change.']
    ],
    exclude: [
      'One study reported an increase, whereas another reported an increase.', 'No conflicting evidence was found.',
      'One cohort found no association, whereas the second cohort reported no association.',
      'There is no conflicting evidence.',
      'One study reported an increase, whereas another reported no decrease.',
      'It remains unclear whether the results were inconsistent.'
    ]
  },
  ablation: {
    include: [
      ['Removing the module reduced accuracy by 5 points.'],
      ['An ablation study showed no improvement.'],
      ['移除该模块后准确率没有变化。'],
      ['Ablation of the encoder reduced performance.'],
      ['Removing the fusion block had no effect on accuracy.'],
      ['In the ablation study, accuracy dropped by 2%.'],
      ['Removing this module did not improve accuracy.']
    ],
    exclude: [
      'No ablation study was conducted.', 'An ablation study was not performed.',
      'We plan to conduct an ablation study.', 'We did not run an ablation study.',
      'The proposed ablation study may clarify the contribution.',
      '未开展消融实验。', '消融实验尚未开展。',
      'The ablation results are not available.',
      'We will remove the module to assess its effect.'
    ]
  },
  proof_claim: {
    include: [
      ['Theorem 2 establishes the upper bound.'],
      ['Theorem 3 states the condition.']
    ],
    exclude: [
      'It follows from Lemma 2 that the bound is tight.', '由引理 2 可得该结论。',
      'As shown in Theorem 1, this property is retained.',
      'By Lemma 3 the result follows.',
      '见引理3。'
    ]
  },
  proof_step: {
    include: [['It follows from Lemma 2 that the bound is tight.'], ['由引理 2 可得该结论。']],
    exclude: ['See Lemma 2 for more information.']
  },
  clinical_endpoint: {
    include: [
      ['No serious adverse events occurred.'], ['未发生严重不良事件。'],
      ['No adverse events occurred.', 'No adverse events'],
      ['The primary endpoint was not met.', 'not met'],
      ['主要终点未达到。', '未达到']
    ],
    exclude: [
      'No primary endpoint was specified.', 'The primary outcome was not assessed.', '主要终点未报告。',
      'The primary endpoint has not been specified.',
      'No clinical outcome was prespecified.',
      'The trial did not specify a primary outcome.'
    ]
  }
};
