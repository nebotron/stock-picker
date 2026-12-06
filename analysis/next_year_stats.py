import json,statistics as st
d=json.load(open(__import__('os').path.join(__import__('os').path.dirname(__file__),'..','data','sp500.json')))
P,D=d['price'],d['dividend']
# total-return index, monthly
tr=[1.0]
for i in range(1,len(P)): tr.append(tr[-1]*(P[i]/P[i-1])*(1+D[i]/12/P[i]))
# calendar-year: Dec->Dec, index i = (y-1900)*12+11
yr={}
for y in range(1901,2026):
    a=(y-1-1900)*12+11; b=(y-1900)*12+11
    yr[y]=tr[b]/tr[a]-1
json.dump(yr,open(__import__('os').path.join(__import__('os').path.dirname(__file__),'years.json'),'w'))
def summ(name,xs):
    xs=sorted(xs);n=len(xs)
    q=lambda p: xs[min(n-1,int(p*(n-1)+.5))]
    print(f"{name}: n={n} mean={st.mean(xs)*100:.1f}% median={st.median(xs)*100:.1f}% sd={st.stdev(xs)*100:.1f} pos={sum(x>0 for x in xs)/n*100:.0f}% min={xs[0]*100:.1f} p25={q(.25)*100:.1f} p75={q(.75)*100:.1f} max={xs[-1]*100:.1f}")
ys=sorted(yr)
down=[(y,yr[y],yr[y+1]) for y in ys if y+1 in yr and yr[y]<-.10]
up=[(y,yr[y],yr[y+1]) for y in ys if y+1 in yr and yr[y]>.10]
summ("all years",list(yr.values()))
summ("after drop>10%",[n for _,_,n in down]); summ("after gain>10%",[n for _,_,n in up])
print("DOWN:",[(y,round(a*100,1),round(b*100,1)) for y,a,b in down])
# rolling 12m monthly
r12=[tr[i+12]/tr[i]-1 for i in range(len(tr)-12)]
dn=[r12[i+12] for i in range(len(r12)-12) if r12[i]<-.1]; upm=[r12[i+12] for i in range(len(r12)-12) if r12[i]>.1]
summ("rolling all",r12[:len(r12)-12]);summ("rolling after drop",dn);summ("rolling after gain",upm)
print(yr[2025] if 2025 in yr else None)
