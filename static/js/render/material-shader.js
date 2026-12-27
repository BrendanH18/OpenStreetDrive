// Preserve the material's existing patches and capture its key before replacing the hook.
// Three's default key depends on the current onBeforeCompile function.
export function extendShader(material, key, patch) {
  const compile = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    patch(shader);
  };
  material.customProgramCacheKey = () => `${key}-${baseKey}`;
  return material;
}
