import everyone from "@everyonesradio/config/eslint";

export default everyone({
  tsconfigRootDir: import.meta.dirname,
  importPathGroups: [
    { pattern: "@lib/**", group: "internal", position: "before" },
    { pattern: "react-icons/**", group: "internal", position: "after" },
  ],
});
