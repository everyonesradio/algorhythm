import everyone from "@everyonesradio/config/eslint";

export default everyone({
  tsconfigRootDir: import.meta.dirname,
  // Icons sit in their own block after the app's own imports.
  importPathGroups: [
    { pattern: "@lib/**", group: "internal", position: "before" },
    { pattern: "react-icons/**", group: "internal", position: "after" },
  ],
});
