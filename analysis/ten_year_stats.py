import json,statistics as st,numpy as np
from scipy import stats
import statsmodels.api as sm
yr={int(k):v for k,v in json.load(open(__import__('os').path.join(__import__('os').path.dirname(__import__('os').path.abspath(__file__)),'years.json'))).items()}
H=10
def fwd(y):  # annualized total return over years y+1..y+H
    g=1
    for k in range(1,H+1): g*=1+yr[y+k]
    return g**(1/H)-1
base=[y for y in range(1901,2026) if y+H in yr]   # prior year y must be in data; next H years complete
F={y:fwd(y) for y in base}
allv=[F[y] for y in base]; M=st.mean(allv)
print(f"all n={len(allv)} mean={M*100:.2f} med={st.median(allv)*100:.2f} sd={st.stdev(allv)*100:.2f} pos={np.mean(np.array(allv)>0)*100:.0f} min={min(allv)*100:.1f} max={max(allv)*100:.1f}")
out={}
for name,cond in [("drop",lambda r:r<-.1),("gain",lambda r:r>.1)]:
    S=[y for y in base if cond(yr[y])]; g=[F[y] for y in S]; rest=[F[y] for y in base if y not in S]
    w=stats.ttest_ind(g,rest,equal_var=False,alternative='greater')
    # HAC regression on dummy
    X=sm.add_constant(np.array([1.0 if y in S else 0.0 for y in base])); Y=np.array(allv)
    r=sm.OLS(Y,X).fit(cov_type='HAC',cov_kwds={'maxlags':H-1})
    p_hac=r.pvalues[1]/2 if r.params[1]>0 else 1-r.pvalues[1]/2
    mw=stats.mannwhitneyu(g,rest,alternative='greater')
    print(f"{name} n={len(g)} mean={st.mean(g)*100:.2f} med={st.median(g)*100:.2f} sd={st.stdev(g)*100:.2f} pos={np.mean(np.array(g)>0)*100:.0f} min={min(g)*100:.1f} max={max(g)*100:.1f} diff={(st.mean(g)-M)*100:+.2f} diffrest={(st.mean(g)-st.mean(rest))*100:+.2f} welch={w.pvalue:.4f} hac={p_hac:.4f} se_hac={r.bse[1]*100:.2f} mw={mw.pvalue:.4f}")
    if name=="drop": print([(y,round(yr[y]*100,1),round(F[y]*100,1),round(((1+F[y])**H-1)*100)) for y in S])
    out[name]=[(y+1,F[y]*100) for y in S]
out['all']=[(y+1,F[y]*100) for y in base]
json.dump(out,open(__import__('os').path.join(__import__('os').path.dirname(__import__('os').path.abspath(__file__)),'ten_year.json'),'w'))
