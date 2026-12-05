# Slow Neutrons, Sustained Fission

A static, interactive reactor-core illustration. Moving dots represent neutrons; choose subcritical, critical, or prompt-critical behavior and observe a qualitative change in the neutron population. The page also explains neutron moderation, U-235 fission, heat transfer, and the difference between first criticality and connecting a turbine-generator to the grid.

## Run it

Open `index.html` in a browser, or serve the directory locally:

```bash
python3 -m http.server 8080 --directory reactor_criticality_demo
```

Then visit <http://localhost:8080>.

## Model note

The dot counts, movement, and animation speeds are illustrative only. They are not reactor data, a core calculation, a prompt-critical time scale, or operating guidance. The app also notes that fast reactors can be critical without a moderator, and that natural U-235 decay is distinct from the induced fission that supplies most reactor heat.
