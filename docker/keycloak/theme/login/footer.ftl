<#macro content>
  <footer>
    <#if client?? && client.clientId == "dispatch">Waygon Dispatch<#elseif client?? && client.clientId == "driver">Waygon Driver<#else>Waygon</#if>
  </footer>
</#macro>
