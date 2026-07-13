# 📦 Models Directory

Place your 3D food model files here.

## Required Files

### GLB File (Required)
- **Name:** `food.glb`
- **Format:** glTF Binary (.glb)
- **Usage:** Used for the 3D preview in the browser

### USDZ File (Optional, recommended for iOS AR)
- **Name:** `food.usdz`
- **Format:** Universal Scene Description (.usdz)
- **Usage:** Used for the native AR Quick Look experience on iPhone/iPad

## How to Convert GLB → USDZ

If you only have a `.glb` file and want the best iOS AR experience:

1. **Online:** Use [https://products.groupdocs.app/conversion/glb-to-usdz](https://products.groupdocs.app/conversion/glb-to-usdz)
2. **Reality Converter (Mac):** Download Apple's free [Reality Converter](https://developer.apple.com/augmented-reality/tools/) app — drag in your GLB and export as USDZ
3. **Blender:** Export as USD with the USDZ option

## After Adding Your Model

Open `ar-viewer.html` and update the `src` attribute:

```html
<!-- Change the src to point to your model -->
<model-viewer
  src="models/food.glb"
  ios-src="models/food.usdz"
  ...
>
```
// New computer 
// npm install
// npm start


/data
/.glb
/.usdz
/users.json
/models.json
/models/
/models/food.glb
/models/food.usdz
