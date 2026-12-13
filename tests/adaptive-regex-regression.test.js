const test = require('node:test');
const { highlights } = require('./helpers/offline-highlights.js');
const assert = require('node:assert/strict');

const {
  validateUnifiedCategory
} = require('../extension/core/category-store.js');
const {
  createAdaptiveCategoryCatalog,
  createUnifiedCategoryCatalog
} = require('../extension/core/adaptive-catalog.js');

const catalog = createUnifiedCategoryCatalog();
const adaptiveCategoryIds = Object.keys(createAdaptiveCategoryCatalog())
  .filter(categoryId => catalog[categoryId].enabledEngines.includes('regex'))
  .filter(categoryId => ![
    'hypothesis', 'objective', 'method', 'result', 'conclusion', 'comparison',
    'limitation', 'future', 'causality', 'emphasis', 'evidence',
    'interpretation', 'semantic_match'
  ].includes(categoryId));

const CASES = {
  scientific_question: {
    positive: 'We asked whether group assignment predicts recovery.',
    negative: 'We measured recovery at two time points.'
  },
  known_background: {
    positive: 'Previous studies have shown that microglia remodel synapses.',
    negative: 'We found that microglia remodeled synapses after treatment.'
  },
  knowledge_gap: {
    positive: 'How microglia select synapses remains unclear.',
    negative: 'We measured how microglia selected synapses.'
  },
  study_strategy: {
    positive: 'To address this question, we combined imaging and perturbation.',
    negative: 'Sections were washed and imaged three times.'
  },
  key_result: {
    positive: 'The key finding was that receptor loss prevented degeneration.',
    negative: 'A quality-control result is provided in Supplementary Table 2.'
  },
  significance_novelty: {
    positive: 'To our knowledge, this study is the first to connect these pathways.',
    negative: 'This pathway is important in many tissues.'
  },
  driver_intervention: {
    positive: 'Following treatment with the inhibitor, signaling declined.',
    negative: 'The inhibitor is widely used in biochemical assays.'
  },
  association_evidence: {
    positive: 'Receptor abundance was positively correlated with survival.',
    negative: 'Receptor blockade prevented neuronal loss.'
  },
  causal_effect: {
    positive: 'The intervention led to a sustained reduction in inflammation.',
    negative: 'Inflammation and age were measured at baseline.'
  },
  mechanism_mediator: {
    positive: 'The protective effect was mediated by receptor signaling.',
    negative: 'Receptor signaling changed after treatment.'
  },
  necessity_evidence: {
    positive: 'Receptor signaling was required for the protective response.',
    negative: 'Receptor signaling was detected during the response.'
  },
  sufficiency_evidence: {
    positive: 'Receptor activation alone was sufficient to induce recovery.',
    negative: 'Receptor activation accompanied recovery.'
  },
  rescue_evidence: {
    positive: 'Re-expression of the receptor fully rescued the phenotype.',
    negative: 'Re-expression altered receptor abundance.'
  },
  temporal_dose_evidence: {
    positive: 'The response increased in a dose-dependent manner.',
    negative: 'The response differed between treatment groups.'
  },
  cross_system_validation: {
    positive: 'The finding was replicated in an independent cohort.',
    negative: 'The finding was reanalyzed in the discovery cohort.'
  },
  mechanism_gap: {
    positive: 'The underlying mechanism remains unknown.',
    negative: 'The mechanism involves receptor phosphorylation.'
  },
  alternative_mechanism: {
    positive: 'The phenotype could instead reflect altered metabolism.',
    negative: 'The phenotype reflected altered metabolism.'
  },
  design_control: {
    positive: 'Participants were randomized to a double-blind placebo-controlled trial.',
    negative: 'Participants were observed during routine clinical care.'
  },
  sample_population: {
    positive: 'We enrolled 120 patients from three hospitals.',
    negative: 'The assay was repeated 120 times.'
  },
  measurement_validity: {
    positive: 'Inter-rater reliability was assessed before the primary analysis.',
    negative: 'Two investigators collected the measurements.'
  },
  effect_uncertainty: {
    positive: 'The hazard ratio was 0.72 with a 95% confidence interval.',
    negative: 'Survival was higher in the treatment group.'
  },
  statistical_robustness: {
    positive: 'The association persisted in a prespecified sensitivity analysis.',
    negative: 'The association had a nominal P value of 0.04.'
  },
  confounding_reverse_causality: {
    positive: 'Residual confounding and reverse causality cannot be excluded.',
    negative: 'Covariates were recorded at enrollment.'
  },
  causal_overreach: {
    positive: 'The observational design precludes causal inference.',
    negative: 'The randomized intervention reduced the primary outcome.'
  },
  alternative_explanation: {
    positive: 'Another possible explanation is differential follow-up.',
    negative: 'Differential follow-up was not observed.'
  },
  replication_external_validation: {
    positive: 'The model was externally validated in a separate hospital.',
    negative: 'The model was tuned using cross-validation in the development data.'
  },
  generalizability: {
    positive: 'These findings may not be generalizable to older adults.',
    negative: 'Older adults were included in the study.'
  },
  statistical_vs_practical_significance: {
    positive: 'The difference was statistically significant but not clinically meaningful.',
    negative: 'The difference met the prespecified significance threshold.'
  },
  transparency_reproducibility: {
    positive: 'Data and source code are available in a public repository.',
    negative: 'The authors analyzed the source data.'
  },
  review_scope_thesis: {
    positive: 'This review summarizes the current evidence on microglial signaling.',
    negative: 'This experiment tested microglial signaling in mice.'
  },
  evidence_consensus: {
    positive: 'Multiple studies have shown a consistent protective effect.',
    negative: 'One study reported a protective effect.'
  },
  conflicting_evidence: {
    positive: 'Studies have yielded conflicting findings.',
    negative: 'All studies reported the same direction of effect.'
  },
  heterogeneity_source: {
    positive: 'Substantial between-study heterogeneity reflected population differences.',
    negative: 'The studies enrolled participants from several populations.'
  },
  evidence_quality_certainty: {
    positive: 'The evidence was rated as low certainty because of risk of bias.',
    negative: 'The review included several randomized trials.'
  },
  integrative_framework: {
    positive: 'We propose an integrative framework that connects these findings.',
    negative: 'We analyzed each finding separately.'
  },
  author_synthesis: {
    positive: 'Taken together, the evidence supports a context-dependent effect.',
    negative: 'Smith et al. reported a context-dependent effect.'
  }
};

const FIELD_CUES = {
  algorithm_design:['Our encoder combines the two inputs.','编码器采用两层注意力。'],
  benchmark_baseline:['We compared against the baseline under equal compute.','该方法优于基线。'],
  ablation:['Removing the module decreased accuracy.','移除该模块后误差上升。'],
  resource_cost:['Training required 56 GPU-hours.','训练耗时为三小时。'],
  proof_claim:['Theorem 4 establishes existence.','定理二给出了存在条件。'],
  proof_step:['It follows from Lemma 2 that the map is injective.','由引理三可得这个映射为单射。'],
  identification:['A synthetic control was used to estimate the counterfactual.','作者采用断点回归估计政策效应。'],
  identification_check:['We report a joint test of pre-trends.','研究报告了事前系数联合检验的结果。'],
  instrument_calibration:['We applied a flat-field correction.','我们进行了平场校正。'],
  observation_signal:['We estimated transit depths for both bands.','两个波段的凌星深度存在差异。'],
  structural_comparison:['We report backbone RMSD for each prediction.','我们与晶体结构比较并报告误差。'],
  clinical_endpoint:['We recorded serious adverse reactions during follow-up.','随访期间记录了严重不良事件。'],
  material_characterization:['The Raman spectra distinguish the two phases.','晶格间距由测量确定。'],
  field_sampling:['The sites were sampled each month.','各站点每月采样一次。'],
  engineering_tradeoff:['Throughput increased at the expense of reliability.','降低延迟但增加了功耗。'],
  measurement_construct:['Factor loadings supported the two-dimensional scale.','研究报告了量表信度。'],
  qualitative_material:['Two researchers coded the transcripts independently.','两位研究者对访谈逐字稿编码。'],
  policy_context:['The pilot cities became eligible in 2014.','政策实施时点因地区而异。'],
  legal_authority:['The court decided the case pursuant to article 12.','法院依据该法第三条审理案件。'],
  normative_argument:['The majority reasoned that the statute protects reliance.','少数意见认为该解释过宽。'],
  source_provenance:['A contemporaneous account places the event in May.','档案馆藏号可以追溯副本来源。'],
  textual_evidence:['The variant reading changes the subject of the passage.','此处异文改变了叙述视角。'],
  language_corpus:['The corpus contains 12000 annotated tokens.','统计基于对齐的平行语料。'],
  design_evaluation:['Task completion rate improved in the second prototype.','参与者试用原型后任务完成率提高。'],
  assumption_sensitivity:['Varying the prior changed the estimated amplitude.','更换先验后参数区间变宽。'],
  implementation_artifact:['We fixed the compiler version for both builds.','复现时需固定编译器版本。'],
  learning_transfer:['Scores on the delayed post-test were higher.','两组的延迟后测成绩不同。']
};

for (const [categoryId, samples] of Object.entries(FIELD_CUES)) {
  test(categoryId + ' distinguishes reported evidence from planned work in English and Chinese', () => {
    for (const mode of ['word', 'sentence']) {
      for (const sample of samples) {
        const future = /[一-鿿]/u.test(sample) ? '未来研究将' + sample : 'Future work: ' + sample;
        assert.ok(highlights(catalog[categoryId], sample, mode).length, sample);
        assert.equal(highlights(catalog[categoryId], future, mode).length, 0, future);
      }
    }
  });
}

test('all adaptive categories ship executable and safe built-in regex', () => {
  assert.deepEqual(adaptiveCategoryIds.sort(), [...Object.keys(CASES), ...Object.keys(FIELD_CUES)].sort());
  adaptiveCategoryIds.forEach(categoryId => {
    const category = catalog[categoryId];
    assert.ok(category.regex.phrases.length + category.regex.expressions.length > 0,
      categoryId);
    assert.deepEqual(validateUnifiedCategory(category), [], categoryId);
  });
});

for (const [categoryId, cases] of Object.entries(CASES)) {
  test(`${categoryId} conservative regex accepts its cue and rejects a near negative`, () => {
    const category = catalog[categoryId];
    assert.equal(matches(category, cases.positive), true,
      `expected positive: ${cases.positive}`);
    assert.equal(matches(category, cases.negative), false,
      `expected negative: ${cases.negative}`);
  });
}

test('corpus-derived anti-patterns do not activate semantically stronger categories', () => {
  const negatives = {
    causal_effect: [
      'Immunotherapy has led to important clinical advances over the past decade.'
    ],
    mechanism_mediator: [
      'Receptor signaling is required for resistance acquisition.',
      'Mass spectrometry depends on identification of modification-induced shifts.'
    ],
    significance_novelty: [
      'Future technologies will advance our understanding of the disease.',
      'A previously published assay paves the way for routine screening.'
    ],
    cross_system_validation: [
      'Further in vitro and in vivo experiments are necessary.'
    ],
    alternative_mechanism: [
      'Alternatively, a T-tube mixer can be used to mix the reagents.'
    ],
    replication_external_validation: [
      'These preliminary data require independent validation.'
    ],
    statistical_vs_practical_significance: [
      'We evaluated the clinical relevance of the biomarker.',
      'This section discusses the clinical importance of the pathway.'
    ],
    heterogeneity_source: [
      'The trial was not powered to measure subgroup differences.'
    ]
  };
  Object.entries(negatives).forEach(([categoryId, sentences]) => {
    sentences.forEach(sentence => {
      assert.equal(matches(catalog[categoryId], sentence), false,
        `${categoryId}: ${sentence}`);
    });
  });
});

test('concise Nature-style abstracts retain their gap, method, result, evidence, and significance cues', () => {
  const sentences = {
    knowledge_gap:
      'It is not clear if satellites of brown dwarf companions can be called exomoons.',
    method:
      'Applying radial velocity analysis to the spectra, we find a periodic signal.',
    result:
      'We find what appears to be the periodic signal of at least one orbiting satellite.',
    evidence:
      'In this work, we present evidence of an exosatellite orbiting the companion.',
    significance_novelty:
      'It is a marked step towards the first uncontroversial detection.'
  };
  Object.entries(sentences).forEach(([categoryId, sentence]) => {
    assert.equal(matches(catalog[categoryId], sentence), true,
      `${categoryId}: ${sentence}`);
  });
});

function matches(category, text) {
  return highlights(category, text).length > 0;
}
