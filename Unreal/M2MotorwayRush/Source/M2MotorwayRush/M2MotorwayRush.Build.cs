// Copyright Epic Games, Inc. All Rights Reserved.
// Use of this file is governed by the Unreal Engine End User License Agreement in LICENSE.txt (https://www.unrealengine.com/eula), unless a custom license from Epic governs your use.

using UnrealBuildTool;

public class M2MotorwayRush : ModuleRules
{
	public M2MotorwayRush(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;

		PublicDependencyModuleNames.AddRange(new string[] {
			"Core",
			"CoreUObject",
			"Engine",
			"InputCore",
			"EnhancedInput",
			"ChaosVehicles",
			"ProceduralMeshComponent",
			"PhysicsCore",
			"UMG",
			"Slate",
			"ProceduralMeshComponent"
		});

		PublicIncludePaths.AddRange(new string[] {
			"M2MotorwayRush",
			"M2MotorwayRush/SportsCar",
			"M2MotorwayRush/OffroadCar",
			"M2MotorwayRush/Variant_OffRoad",
			"M2MotorwayRush/Variant_TimeTrial",
			"M2MotorwayRush/Variant_TimeTrial/UI",
			"M2MotorwayRush/M2"
		});

		PrivateDependencyModuleNames.AddRange(new string[] { });

		// Uncomment if you are using Slate UI
		// PrivateDependencyModuleNames.AddRange(new string[] { "Slate", "SlateCore" });

		// Uncomment if you are using online features
		// PrivateDependencyModuleNames.Add("OnlineSubsystem");

		// To include OnlineSubsystemSteam, add it to the plugins section in your uproject file with the Enabled attribute set to true
	}
}
