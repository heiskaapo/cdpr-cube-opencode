# Slow Neutrons, Sustained Fission

A static, interactive explainer for neutron moderation, U-235 fission, criticality, heat transfer, and the difference between first criticality and connecting a turbine-generator to the grid.

## Run it

Open `index.html` in a browser, or serve the directory locally:

```bash
python3 -m http.server 8080 --directory reactor_criticality_demo
```

Then visit <http://localhost:8080>.

## Model note

The moderation and boron sliders use invented, normalized coefficients to make subcritical, critical, and growing trends visible. They are not reactor data, a core calculation, or operating guidance. The app also notes that fast reactors can be critical without a moderator, and that natural U-235 decay is distinct from the induced fission that supplies most reactor heat.
