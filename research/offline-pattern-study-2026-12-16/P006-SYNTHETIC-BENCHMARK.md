# P006 — Independent synthetic ranking benchmark
Checkpoint: P006_SYNTHETIC_BENCHMARK_VERIFIED

## Scope
Synthetic factory quality inspection only. No market data, real securities, live connections, or market-derived weights. Three deliberately invented data-generating scenarios, not claims about financial data. Five methods. Each scenario uses ten independent seeds 6100–6109; each seed generates 5,000 training and 5,000 separate test products, in test batches of 50 (100 batches). Total 150,000 test products, 3,000 batches. NumPy 2.3.5, scikit-learn 1.8.0. Two full runs returned identical results.

## Reproduction
For each scenario and seed initialize numpy.random.default_rng(seed). Generate X shape (5000,3) uniform(-1,1); columns a,b,c. Compute logit z:
additive: -2+2*a+1.2*b+0.4*c
interaction: -2+0.6*a+0.3*b+4*a*b
null: constant -2
Generate y = (rng.random(5000) < sigmoid(z)).astype(int). Repeat with same RNG for independent test data.
Methods: random = rng.random(5000); single = test a; equal = row mean; linear = sklearn LogisticRegression(solver='liblinear',random_state=0) fit on training features and labels, test decision_function; quadratic = same classifier with PolynomialFeatures(2,include_bias=False) fit on training data, transform test. Stable descending sort within each 50-product test batch. Assert each sorted batch retains original positive count. Count positives at rank 1, ranks 1–5, and batches with >=1 positive among first five. AUC is arithmetic mean of per-seed roc_auc_score(y_test,score). Assert complete results identical on rerun. No parameter tuning.

## Results
Columns: scenario,method,rank1 positive /1000,top5 positive /5000,any5 batches /1000,mean AUC.
additive,random,185,921,633,.501288
additive,single,481,2248,949,.759096
additive,equal,642,2558,972,.767136
additive,linear,678,2809,981,.804513
additive,quadratic,676,2788,983,.803563
interaction,random,166,908,628,.501355
interaction,single,330,1557,834,.597252
interaction,equal,628,2163,940,.600211
interaction,linear,789,2874,976,.621914
interaction,quadratic,785,3051,982,.803583
null,random,113,618,474,.501625
null,single,111,599,476,.497276
null,equal,106,585,458,.496981
null,linear,131,649,500,.507088
null,quadratic,138,612,471,.500092
Positive test products per 50,000: additive 9254, interaction 8945, null 6008.
Rank1 rate = count/1000; top5 precision = count/5000; any5 rate = count/1000. AUC measures global discrimination. The quadratic method improved interaction AUC and top5 precision but did not improve rank1 in this experiment. Null AUC remains near 0.5, and observed rank1 differences do not imply predictive ability. Synthetic rates depend on invented generative models and do not estimate market performance.

Next P007: QA and reproducibility audit of descriptive study and separate synthetic experiment, then P100 final synthesis.